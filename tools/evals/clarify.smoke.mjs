// 通过网页接口重放单轮请求与跨轮补充。模型为脚本，计算、按键和打印由隔离 ROM 实际完成。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { decodeStackNibbles } from '../packages/shared/dist/src/index.js'
import { startWebServer } from '../packages/mac50g-agent/dist/src/web.js'
import { entryKeys } from '../packages/mac50g-agent/dist/src/rpn-entry.js'
import { answer, askOutput, original, proposeOutput, question, selectOutput,
  singleIntent, singleInterpretation, singlePlan, tool } from '../packages/mac50g-agent/dist/test/output-question-fixture.js'
import { encodeCommand } from '../packages/mac50g-agent/dist/src/sequence/command.js'
import { encodeObject } from '../packages/mac50g-agent/dist/src/sequence/object.js'
import { withHost } from './host.mjs'

// 对实测矩阵做 Bareiss 整数消元，独立于设备和模型的行列式读数。
function determinant(matrix) {
  const rows = matrix.map(row => [...row])
  let previous = 1n
  let sign = 1n
  for (let k = 0; k < rows.length - 1; ++k) {
    const pivot = rows.findIndex((row, i) => i >= k && row[k] !== 0n)
    if (pivot < 0) return 0n
    if (pivot !== k) {
      const first = rows[k]
      rows[k] = rows[pivot]
      rows[pivot] = first
      sign *= -1n
    }
    for (let i = k + 1; i < rows.length; ++i) {
      for (let j = k + 1; j < rows.length; ++j) {
        rows[i][j] = (rows[k][k] * rows[i][j] - rows[i][k] * rows[k][j]) / previous
      }
    }
    previous = rows[k][k]
  }
  return sign * rows.at(-1).at(-1)
}

const actions = ['RANM', 'DUP', 'DET', 'SWAP', 'PR1', 'SWAP', 'PR1']
const submission = [{ push: '{10 10}' }, ...actions.map(cmd => ({ cmd }))]

async function turnOff(client) {
  await client.callTool('press_keys', { keys: ['rightShift', 'on'], intervalMs: 300, holdMs: 60 })
  for (let i = 0; i < 40; i++) {
    await delay(100)
    const state = await client.callTool('get_status', {})
    if (state.shutdown && state.cpuIdle && !state.keyboardPending && !state.heldKeys.length) {
      assert.equal(state.stackDepth, 1)
      return
    }
  }
  assert.fail('隔离计算器未进入关机状态')
}

async function printMatrix(t, { reviewed = false, single = false }) {
  const directory = await mkdtemp(join(tmpdir(), 'm50-output-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const old = process.env.MAC50G_AGENT_LOG_DIR
  process.env.MAC50G_AGENT_LOG_DIR = directory
  t.after(() => {
    if (old === undefined) delete process.env.MAC50G_AGENT_LOG_DIR
    else process.env.MAC50G_AGENT_LOG_DIR = old
  })
  await withHost(['seven', 'three', 'enter'], async (client, trace) => {
    const stack = level => client.callTool('read_stack', { level })
    const bottom = await stack(1)
    assert.equal(bottom.text, '73')
    assert.ok(bottom.nibblesBase64)
    assert.equal((await client.callTool('read_printer', {})).bytes, 0)
    // 旧入口保留关机唤醒回归，默认审阅入口从已开机主栈开始。
    if (single && !reviewed) await turnOff(client)
    const start = trace().length
    const edges = () => trace().slice(start)
    const calls = []
    let connections = 0
    let launch = reviewed
    let approvals = 0
    const replies = reviewed ? [
      ...(single ? [] : [tool('ask_user', { question }), tool('resolve_turn', { action: 'continue' })]),
      tool('execute_sequence', { steps: submission }),
    ] : single ? [singleInterpretation(), singlePlan()] : [askOutput(), selectOutput(), proposeOutput()]
    // 单轮审阅用例必须走真实默认配置，双轮用例仍在追问后翻转策略以检验会话绑定。
    const policy = single ? (reviewed ? {} : { sequenceRollout: () => false }) : { sequenceRollout: () => launch }
    const server = await startWebServer({
      port: 0, webDist: directory, settleMs: 0, maxIterations: 5,
      ...policy,
      createProvider: () => ({ name: 'script', async complete({ tools, messages }) {
        if (reviewed && !replies.length) {
          assert.deepEqual(tools.map(t => t.name), ['finish_task'])
          calls.push('finish_task')
          const [receipt, lcd] = messages.at(-1).content
          assert.equal(lcd.type, 'image')
          const result = JSON.parse(receipt.text)
          assert.equal(result.status, 'completed')
          assert.equal(result.steps.length, 8)
          assert.ok(result.steps.every(step => step.stack.levels.length === step.stack.depth))
          return tool('finish_task', { values: result.stack.levels.slice(0, -1).map(l => l.value), prints: 2 })
        }
        const response = replies.shift()
        assert.ok(response)
        const action = response.calls[0].name
        calls.push(action)
        if (reviewed) {
          assert.ok(tools.some(t => t.name === action))
          assert.ok(!tools.some(t => t.name === 'interpret_request' || t.name === 'execute_plan'))
          if (action === 'resolve_turn') {
            const query = JSON.parse(messages[0].content)
            assert.deepEqual(query.pending, { original, question })
            assert.ok(query.current.endsWith(answer))
          }
        } else assert.deepEqual(tools.map(t => t.name), [action])
        if (action === 'resolve_request') {
          const query = JSON.parse(messages[0].content)
          assert.equal(query.pending.facts.original, original)
          assert.equal(query.pending.questions[0].question, question)
          assert.equal(query.reply, answer)
        }
        if (action === 'execute_plan') {
          assert.deepEqual(JSON.parse(messages[0].content).request.turns, single ? [singleIntent] : [original, answer])
        }
        return response
      } }),
      createMCPClient: () => ({
        async connect() {
          assert.equal(replies.length, 0)
          connections++
        },
        callTool: (...args) => client.callTool(...args),
        listTools: signal => client.listTools(signal),
        async close() {},
      }),
    })
    async function run(intent, history = []) {
      const response = await fetch(server.url + '/api/run', {
        method: 'POST', body: JSON.stringify({ provider: 'deepseek', apiKey: 'fixture', language: 'en',
          conversationId: 'print-goals', intent, history }),
      })
      assert.equal(response.status, 200)
      let buffer = '', done
      // 审批和工具事件共用 SSE。同一网络块可能跨越两个事件，按空行分帧。
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        const frames = (buffer + chunk).split('\n\n')
        buffer = frames.pop()
        for (const frame of frames) {
          const event = JSON.parse(frame.slice(6))
          if (event.type === 'done' || event.type === 'error') done = event
          if (event.type !== 'confirmation') continue
          assert.equal(reviewed, true)
          assert.equal(event.kind, 'sequence')
          assert.equal(event.intent, single ? singleIntent : original + '\n' + answer)
          assert.deepEqual(event.operations, ['PUSH {10 10}', ...actions])
          assert.deepEqual(event.prints, ['RANM({10 10})#1', 'DET(RANM({10 10})#1)'])
          assert.deepEqual(event.goals, event.prints.toReversed())
          assert.equal((await client.callTool('get_status', {})).inputLocked, false)
          assert.deepEqual(edges(), [])
          const confirm = async extra => (await fetch(server.url + '/api/confirm', {
            method: 'POST', body: JSON.stringify({ id: event.id, approved: true, ...extra }),
          })).status
          assert.equal(await confirm({ steps: [] }), 409)
          assert.equal(await confirm({ id: 'stale' }), 409)
          assert.equal(await confirm({}), 200)
          assert.equal(await confirm({}), 409)
          approvals++
        }
      }
      assert.equal(done.type, 'done', done.message)
      return done.result
    }
    async function clarify() {
      const first = await run(original)
      assert.equal(first.status, 'awaiting_confirmation')
      assert.equal(first.answer, question)
      assert.equal(connections, 0)
      assert.deepEqual(edges(), [])
      // 新发布策略只作用于后续会话，不能在追问和补充之间换版本。
      launch = !reviewed
      return run(answer, [{ role: 'user', content: original }, { role: 'assistant', content: first.answer }])
    }
    try {
      const last = single ? await run(singleIntent) : await clarify()
      assert.equal(approvals, Number(reviewed))
      assert.deepEqual(calls, reviewed ? [...(single ? [] : ['ask_user', 'resolve_turn']), 'execute_sequence', 'finish_task']
        : single ? ['interpret_request', 'execute_plan'] : ['interpret_request', 'resolve_request', 'execute_plan'])
      assert.equal(connections, 1)
      assert.equal(last.verified, true, last.answer)
      const keys = reviewed
        ? [...encodeObject('{10 10}').keys, ...actions.flatMap(cmd => encodeCommand(cmd).keys)]
        : [...(single ? ['on'] : []), ...entryKeys('{10 10}'), ...entryKeys('RANM'), 'enter', ...entryKeys('DET'),
        ...entryKeys('SWAP'), ...entryKeys('PR1'), ...entryKeys('SWAP'), ...entryKeys('PR1')]
      assert.deepEqual(last.keys, keys)
      assert.deepEqual(edges().map(e => (e.down ? '>' : '<') + e.key), keys.flatMap(k => ['>' + k, '<' + k]))
      const source = decodeStackNibbles((await stack(2)).nibblesBase64)
      assert.equal(source.objectType, 'matrix')
      const rows = [...source.formula.matchAll(/\[([\d -]+)\]/g)].map(m => m[1].trim().split(/ +/).map(BigInt))
      assert.equal(rows.length, 10)
      assert.ok(rows.every(row => row.length === 10 && row.every(n => n >= -9n && n <= 9n)))
      const expected = String(determinant(rows))
      const value = await stack(1)
      assert.equal(value.depth, 3)
      assert.equal(value.text, expected)
      assert.equal((await stack(3)).nibblesBase64, bottom.nibblesBase64)
      const paper = await client.callTool('read_printer', {})
      const lines = paper.text.split('\n')
      assert.equal(lines.pop(), expected)
      const printed = '[' + rows.map(row => '[ ' + row.join(' ') + ' ]').join(' ') + ']'
      assert.equal(lines.join(''), printed)
      assert.equal(paper.bytes, printed.length + expected.length + 2 * (rows.length + 1))
      const final = await client.callTool('get_status', {})
      assert.equal(final.inputLocked, false)
      assert.equal(final.shutdown, false)
      t.diagnostic('核对 100 个原始元素，行列式 ' + expected + '，纸带 ' + paper.bytes + ' 字节、' + edges().length + ' 个键盘边沿。')
    } finally {
      await server.close()
    }
  })
}

for (const reviewed of [false, true]) test((reviewed ? '审阅入口' : '旧入口') +
  '网页同会话补全打印对象，原矩阵与行列式各一份，保留旧栈', t => printMatrix(t, { reviewed }))

test('旧入口网页单轮指定两个打印对象，关机时只唤醒一次，按序打印原矩阵和行列式',
  t => printMatrix(t, { single: true }))

test('默认入口网页单轮提交 10×10 随机方阵请求，审批后按序打印原矩阵和行列式，保留旧栈',
  t => printMatrix(t, { single: true, reviewed: true }))
