// 只用隔离 ROM 和脚本模型。独立于冻结的付费配对，不把修复后回放混入原始成绩。
import assert from 'node:assert/strict'
import test from 'node:test'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { withHost } from './host.mjs'
import { cases } from './sequence/cases.mjs'
import { fixture } from './sequence/preflight-fixtures.mjs'
import { matrix, verifyFinal } from './sequence/rom-assertions.mjs'
import { bytes, edgeList, inspect, taps, unlocked } from './sequence/trial-device.mjs'

test('英文序数原题的指数只录入一次，隔离 ROM 回读 1024', async () => {
  await withHost([], async (client, edges) => {
    const before = await inspect(client)
    assert.equal(before.stack.depth, 0)
    // 回放原提案，不预置数字出处。第二轮只能用设备回执申报结果。
    const steps = [{ push: '2' }, { push: '10' }, { cmd: '^' }]
    let approvals = 0, requests = 0
    const result = await runAssistant({
      intent: 'Calculate 2 to the 10th power', language: 'en', checkpoint: createCheckpoint(),
      openCalculator: async () => client, options: { maxIterations: 2 },
      sequenceReview: { async confirm(proposal) {
        await unlocked(client)
        assert.deepEqual(edges(), [])
        assert.deepEqual(proposal.steps, steps)
        assert.deepEqual(proposal.prints, [])
        approvals++
        return true
      } },
      provider: { name: 'script', async complete({ messages, tools }) {
        if (++requests === 1) {
          return { kind: 'tool_calls', calls: [{ id: 'run', name: 'execute_sequence', arguments: { steps } }] }
        }
        assert.deepEqual(tools.map(tool => tool.name), ['finish_task'])
        const receipt = JSON.parse(messages.at(-1).content[0].text)
        assert.equal(receipt.status, 'completed')
        assert.deepEqual(receipt.steps.map(s => s.stack.levels.map(l => l.value)), [['2'], ['10', '2'], ['1024']])
        const values = receipt.stack.levels.map(l => l.value)
        return { kind: 'tool_calls', calls: [{ id: 'finish', name: 'finish_task', arguments: { values, prints: 0 } }] }
      } },
    })
    assert.equal(result.verified, true, result.answer)
    assert.deepEqual([approvals, requests], [1, 2])
    const after = await inspect(client)
    assert.deepEqual(after.stack.levels.map(l => l.value), ['1024'])
    assert.deepEqual(after.paper, before.paper)
    assert.deepEqual(edgeList(edges), taps(['two', 'enter', 'one', 'zero', 'enter', 'power']))
  })
})

test('Q16 完成后漏报 finish_task，只补声明，随机矩阵不重建，两张纸带不重印', async t => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const before = await inspect(client)
    const task = cases[15]
    assert.equal(task.id, 'Q16')
    const { steps } = fixture(15)
    const checkpoint = createCheckpoint()
    let approvals = 0, requests = 0, confirmed, taken
    const result = await runAssistant({
      intent: task.query, checkpoint, openCalculator: async () => client,
      sequenceReview: { async confirm(proposal) {
        await unlocked(client)
        assert.deepEqual(edges(), [])
        assert.deepEqual(proposal.steps, steps)
        assert.equal(proposal.prints.length, 2)
        approvals++
        return true
      } },
      options: { maxIterations: 3 },
      provider: { name: 'script', async complete({ messages, tools }) {
        await unlocked(client)
        requests++
        if (requests === 1) {
          return { kind: 'tool_calls', calls: [{ id: 'run', name: 'execute_sequence', arguments: { steps } }] }
        }
        assert.deepEqual(tools.map(t => t.name), ['finish_task'])
        const receipts = messages.filter(m => m.role === 'tool_result')
        assert.equal(receipts.length, 1)
        const current = JSON.parse(receipts[0].content[0].text)
        assert.equal(current.status, 'completed')
        if (requests === 2) {
          confirmed = current
          taken = edgeList(edges)
          return { kind: 'final', text: '没有结构化收尾的正文' }
        }
        assert.deepEqual(current, confirmed)
        assert.deepEqual(edgeList(edges), taken)
        const values = confirmed.stack.levels.slice(0, -1).map(l => l.value)
        return { kind: 'tool_calls', calls: [{ id: 'finish', name: 'finish_task', arguments: { values, prints: 2 } }] }
      } },
    })
    assert.equal(result.verified, true, result.answer)
    assert.deepEqual([approvals, requests], [1, 3])
    const after = await inspect(client)
    const generated = confirmed.steps.filter(s => s.op.cmd === 'RANM')
    assert.equal(generated.length, 1)
    verifyFinal(task, after.stack, matrix(generated[0].stack.levels[0].value))
    const [rank, det] = after.stack.levels.map(x => x.value)
    assert.deepEqual(bytes(after.paper), Buffer.from(det + '\r\n' + rank + '\r\n'))
    assert.equal(after.identities.at(-1), before.identities[0])
    assert.deepEqual(edgeList(edges), taps(result.keys))
    assert.equal(checkpoint.sequence.latest().verified, true)
    t.diagnostic('纸带 ' + after.paper.bytes + ' 字节，按键边沿 ' + taken.length)
  })
})
