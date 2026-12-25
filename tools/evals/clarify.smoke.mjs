// 通过网页接口重放两轮反馈。模型为脚本，计算、按键和打印由隔离 ROM 实际完成。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { decodeStackNibbles } from '../packages/shared/dist/src/index.js'
import { startWebServer } from '../packages/mac50g-agent/dist/src/web.js'
import { entryKeys } from '../packages/mac50g-agent/dist/src/rpn-entry.js'
import { answer, askOutput, original, proposeOutput, question, selectOutput } from '../packages/mac50g-agent/dist/test/output-question-fixture.js'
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

test('网页同会话补全打印对象，原矩阵与行列式各一份，保留旧栈', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'm50-output-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const old = process.env.MAC50G_AGENT_LOG_DIR
  process.env.MAC50G_AGENT_LOG_DIR = directory
  t.after(() => {
    if (old === undefined) delete process.env.MAC50G_AGENT_LOG_DIR
    else process.env.MAC50G_AGENT_LOG_DIR = old
  })
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const stack = level => client.callTool('read_stack', { level })
    const bottom = await stack(1)
    assert.equal(bottom.text, '73')
    assert.ok(bottom.nibblesBase64)
    assert.equal((await client.callTool('read_printer', {})).bytes, 0)
    const calls = []
    let connections = 0
    const replies = [askOutput(), selectOutput(), proposeOutput()]
    const server = await startWebServer({
      port: 0, webDist: directory, settleMs: 0, maxIterations: 5,
      createProvider: () => ({ name: 'script', async complete({ tools, messages }) {
        const response = replies.shift()
        assert.ok(response)
        const action = response.calls[0].name
        calls.push(action)
        assert.deepEqual(tools.map(t => t.name), [action])
        if (action === 'resolve_request') {
          const query = JSON.parse(messages[0].content)
          assert.equal(query.pending.facts.original, original)
          assert.equal(query.pending.questions[0].question, question)
          assert.equal(query.reply, answer)
        }
        if (action === 'execute_plan') {
          assert.deepEqual(JSON.parse(messages[0].content).request.turns, [original, answer])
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
      const done = JSON.parse((await response.text()).trim().split('\n\n').at(-1).slice(6))
      assert.equal(done.type, 'done', done.message)
      return done.result
    }
    try {
      const first = await run(original)
      assert.equal(first.status, 'awaiting_confirmation')
      assert.equal(first.answer, question)
      assert.equal(connections, 0)
      assert.deepEqual(edges(), [])
      const last = await run(answer, [{ role: 'user', content: original }, { role: 'assistant', content: first.answer }])
      assert.deepEqual(calls, ['interpret_request', 'resolve_request', 'execute_plan'])
      assert.equal(connections, 1)
      assert.equal(last.verified, true, last.answer)
      const keys = [...entryKeys('{10 10}'), ...entryKeys('RANM'), 'enter', ...entryKeys('DET'),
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
      assert.equal((await client.callTool('get_status', {})).inputLocked, false)
      t.diagnostic('核对 100 个原始元素，行列式 ' + expected + '，纸带 ' + paper.bytes + ' 字节、' + edges().length + ' 个键盘边沿。')
    } finally {
      await server.close()
    }
  })
})
