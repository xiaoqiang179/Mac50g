// 通过网页接口重放单轮请求与跨轮补充。模型为脚本，计算、按键和打印由隔离 ROM 实际完成。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { decodeStackNibbles } from '../packages/shared/dist/src/index.js'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { startWebServer } from '../packages/mac50g-agent/dist/src/web.js'
import { encodeCommand } from '../packages/mac50g-agent/dist/src/sequence/command.js'
import { encodeObject } from '../packages/mac50g-agent/dist/src/sequence/object.js'
import { withHost } from './host.mjs'
import { finishArgs } from './sequence/finish-fixture.mjs'
import { determinant, matrix } from './sequence/rom-assertions.mjs'
import { bytes, edgeList, inspect, taps, turnOff } from './sequence/trial-device.mjs'

const original = '生成一个随机 10*10矩阵并计算器行列式，然后打印出来'
const answer = '打印原矩阵，结果到打印机'
const question = '只打印行列式还是也打印原矩阵？屏幕显示还是发送到打印机？'
const singleIntent = '生成随机 10*10方阵并计算器行列式，最后打印到打印机，需要打印矩阵本身和行列式的结果'
const tool = (name, args) => ({ kind: 'tool_calls', calls: [{ id: name, name, arguments: args }] })

const actions = ['RANM', 'DUP', 'DET', 'SWAP', 'PR1', 'SWAP', 'PR1']
const submission = [{ push: '{10 10}' }, ...actions.map(cmd => ({ cmd }))]

async function printMatrix(t, { single = false, off = false, automatic = false } = {}) {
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
    if (off) await turnOff(client)
    const start = trace().length
    const edges = () => trace().slice(start)
    const calls = []
    let connections = 0
    let approvals = 0
    const replies = [
      ...(single ? [] : [tool('ask_user', { question }), tool('resolve_turn', { action: 'continue' })]),
      tool('execute_sequence', { steps: submission }),
    ]
    const server = await startWebServer({
      port: 0, webDist: directory, maxIterations: 5,
      createProvider: () => ({ name: 'script', async complete({ tools, messages }) {
        if (!replies.length) {
          assert.deepEqual(tools.map(t => t.name), ['finish_task'])
          calls.push('finish_task')
          const [receipt, lcd] = messages.at(-1).content
          assert.equal(lcd.type, 'image')
          const result = JSON.parse(receipt.text)
          assert.equal(result.status, 'completed')
          assert.equal(result.steps.length, 8)
          assert.ok(result.steps.every(step => step.stack.levels.length === step.stack.depth))
          return tool('finish_task', finishArgs(result.stack.levels.slice(0, -1).map(l => l.value), 2))
        }
        const response = replies.shift()
        assert.ok(response)
        const action = response.calls[0].name
        calls.push(action)
        assert.ok(tools.some(t => t.name === action))
        assert.ok(!tools.some(t => t.name === 'interpret_request' || t.name === 'execute_plan'))
        if (action === 'resolve_turn') {
          const query = JSON.parse(messages[0].content)
          assert.deepEqual(query.pending, { original, question })
          assert.ok(query.current.endsWith(answer))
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
          assert.equal(event.kind, 'sequence')
          assert.equal(event.wake, off ? true : undefined)
          assert.equal(event.intent, single ? singleIntent : original + '\n' + answer)
          assert.deepEqual(event.operations, ['PUSH {10 10}', ...actions])
          assert.equal(event.preservedDepth, 1)
          assert.deepEqual(event.generations, ['RANM({10 10})#1'])
          assert.deepEqual(event.prints, ['RANM({10 10})#1', 'DET(RANM({10 10})#1)'])
          assert.deepEqual(event.goals, event.prints.toReversed())
          const status = await client.callTool('get_status', {})
          assert.equal(status.inputLocked, false)
          assert.equal(status.shutdown, off)
          assert.deepEqual(edges(), [])
          const confirm = async extra => (await fetch(server.url + '/api/confirm', {
            method: 'POST', body: JSON.stringify({ id: event.id, approved: true, ...extra }),
          })).status
          assert.equal(await confirm({ steps: [] }), 409)
          assert.equal(await confirm({ id: 'stale' }), 409)
          // 两种模式共享预检、一次性编号和设备复核。这里模拟页面的选择，实际前端另验。
          const choice = automatic ? { source: 'automatic' } : {}
          assert.equal(await confirm(choice), 200)
          assert.equal(await confirm(choice), 409)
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
      return run(answer, [{ role: 'user', content: original }, { role: 'assistant', content: first.answer }])
    }
    try {
      const last = single ? await run(singleIntent) : await clarify()
      assert.equal(approvals, 1)
      assert.deepEqual(calls, [...(single ? [] : ['ask_user', 'resolve_turn']), 'execute_sequence', 'finish_task'])
      assert.equal(connections, 1)
      assert.equal(last.verified, true, last.answer)
      assert.equal(last.completion, 'complete')
      const keys = [...(off ? ['on'] : []), ...encodeObject('{10 10}').keys,
        ...actions.flatMap(cmd => encodeCommand(cmd).keys)]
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

test('网页同会话补全打印对象，原矩阵与行列式各一份，保留旧栈', t => printMatrix(t))

test('默认入口网页单轮提交 10×10 随机方阵请求，审批后按序打印原矩阵和行列式，保留旧栈',
  t => printMatrix(t, { single: true }))

test('默认入口网页关机时只确认一次，唤醒后生成并打印 10×10 原矩阵和行列式，保留旧栈',
  t => printMatrix(t, { single: true, off: true }))

test('自动执行允许一次唤醒，生成并按序打印 10×10 原矩阵和行列式，保留旧栈',
  t => printMatrix(t, { single: true, off: true, automatic: true }))

test('关机时补充 2×3，读屏不唤醒，确认后打印随机矩阵并保留原有三层', async t => {
  await withHost(['seven', 'three', 'enter', 'one', 'three', 'enter', 'five', 'enter'], async (client, trace) => {
    const before = await inspect(client)
    await turnOff(client, 3)
    const start = trace().length
    const checkpoint = createCheckpoint()
    checkpoint.setSequenceQuestion({ original: '生成随机矩阵并打印', question: '矩阵几行几列？' })
    // 复用补参轮的原提案。额外插入被动读屏，验证模型知道关机后仍能提交。
    const replies = [tool('resolve_turn', { action: 'continue' }), tool('read_calculator', {}),
      tool('execute_sequence', { steps: [{ push: '{2 3}' }, { cmd: 'RANM' }, { cmd: 'PR1' }] })]
    let approvals = 0
    const result = await runAssistant({
      intent: '2*3', checkpoint, openCalculator: async () => client, options: { maxIterations: 4 },
      provider: { name: 'script', async complete({ messages }) {
        if (replies.length) return replies.shift()
        const receipt = JSON.parse(messages.at(-1).content[0].text)
        return tool('finish_task', finishArgs([receipt.stack.levels[0].value], 1))
      } },
      sequenceReview: { async confirm(draft) {
        approvals++
        assert.equal(draft.wake, true)
        assert.deepEqual(draft.operations, ['PUSH {2 3}', 'RANM', 'PR1'])
        assert.equal(draft.preservedDepth, 3)
        assert.deepEqual(draft.generations, ['RANM({2 3})#1'])
        const status = await client.callTool('get_status', {})
        assert.equal(status.shutdown, true)
        assert.equal(status.inputLocked, false)
        assert.equal(trace().length, start)
        return true
      } },
    })
    assert.equal(result.verified, true, result.answer)
    assert.equal(result.completion, 'complete')
    assert.equal(approvals, 1)
    assert.deepEqual(result.keys, ['on', ...encodeObject('{2 3}').keys, ...encodeCommand('RANM').keys, ...encodeCommand('PR1').keys])
    assert.deepEqual(edgeList(trace).slice(start), taps(result.keys))
    const after = await inspect(client)
    assert.deepEqual(after.identities.slice(1), before.identities)
    const rows = matrix(after.stack.levels[0].value)
    assert.deepEqual(rows.map(row => row.length), [3, 3])
    const printed = '[' + rows.map(row => '[ ' + row.join(' ') + ' ]').join('\r\n ') + ']\r\n'
    assert.deepEqual(bytes(after.paper), Buffer.from(printed))
    t.diagnostic('实际纸带 ' + JSON.stringify(printed) + '，保留三层原栈。')
  })
})
