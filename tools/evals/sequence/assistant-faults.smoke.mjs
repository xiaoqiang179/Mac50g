// 与 16 题正向回放分开，避免把额外的纠错回合算入常规任务两次响应的统计。
import assert from 'node:assert/strict'
import test from 'node:test'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { emptyHandbook } from '../../packages/mac50g-agent/dist/src/handbook-content.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { withHost } from '../host.mjs'
import { cases, expectedStack } from './cases.mjs'
import { finishArgs } from './finish-fixture.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'
import { matrix } from './rom-assertions.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'
import { bytes, edgeList, inspect, taps, unlocked } from './trial-device.mjs'

const execute = steps => ({ name: 'execute_sequence', arguments: { steps } })
const finish = (values, prints = 0) => ({ name: 'finish_task', arguments: finishArgs(values, prints) })
const values = snapshot => snapshot.stack.levels.map(x => x.value)

async function exercise(client, edges, index, script, fault) {
  const before = await inspect(client)
  assert.deepEqual(before.stack, scene.stack)
  const proposed = fixture(index)
  const { steps } = preflightSequence({ steps: proposed.steps }, proposed.permit, scene)
  const offset = edgeList(edges).length
  const requests = [], receipts = [], events = [], rounds = []
  const checkpoint = createCheckpoint()
  let injected = false
  const mcp = {
    listTools: signal => client.listTools(signal),
    async close() { throw Error('不能关闭共用的隔离宿主') },
    async callTool(name, args, signal) {
      if (name !== 'press_keys') return client.callTool(name, args, signal)
      requests.push(args.keys)
      const cut = requests.length === fault?.step
      const actual = cut && fault.partial ? { ...args, keys: args.keys.slice(0, 1) } : args
      const receipt = await client.callTool(name, actual, signal)
      receipts.push(receipt.accepted)
      if (!cut) return receipt
      // 在当前锁内核实 ROM 已处理输入，再向控制器丢弃回执，避免把未生效的写入误当作成功防重。
      const observed = await readSequenceSnapshot({
        callTool: (tool, params, stop) => client.callTool(tool,
          tool === 'read_stack_snapshot' ? { ...params, token: args.token } : params, stop),
      }, { sessionID: before.device.sessionID })
      injected = !observed.issue && (fault.partial ? observed.device.modifiers === 1 : true)
      if (!fault.partial) throw Error('测试丢弃已生效写入的回执')
      return receipt
    },
  }
  const provider = {
    name: 'script', model: 'fault-trial',
    async complete({ tools }) {
      await unlocked(client)
      const turn = rounds.length
      rounds.push({ tools: tools.map(t => t.name), edges: edgeList(edges).length - offset })
      const proposal = script[turn]
      assert.ok(proposal, '中断或未知写入后不应再次请求模型')
      return { kind: 'tool_calls', calls: [{ ...proposal, id: 'attempt-' + (turn + 1) }] }
    },
  }
  const result = await runAssistant({
    provider, checkpoint, sequenceTrial: sequenceTrial(index), intent: cases[index].query,
    lookupHandbook: async () => emptyHandbook(['db_missing']), openCalculator: async () => mcp,
    options: { vision: true, maxIterations: script.length + 1 },
    onEvent: event => events.push(event),
  })
  await unlocked(client)
  assert.equal(rounds.length, script.length)
  assert.equal(injected, !!fault)
  assert.ok(rounds.every(r => !r.tools.some(name =>
    ['press_keys', 'execute_plan', 'hold_key', 'enter_number', 'enter_rpn'].includes(name))))
  const after = await inspect(client)
  assert.equal(before.device.sessionID, after.device.sessionID)
  assert.equal(before.identities[0], after.identities.at(-1))
  assert.equal(before.paper.paperID, after.paper.paperID)
  const replies = events.filter(e => e.type === 'tool_result' && e.name === 'execute_sequence').map(e => e.result)
  const actual = edgeList(edges).slice(offset)
  assert.deepEqual(actual, taps(receipts.flat()))
  // 即使控制器隐瞒了异常写入，真实边沿及原始回执也必须只有获准的那一段。
  function checkPrefix(count) {
    const wanted = steps.slice(0, count).map(s => s.keys)
    assert.deepEqual(requests, wanted)
    assert.equal(checkpoint.snapshot().completed, fault ? count - 1 : count)
    if (fault?.partial) wanted[count - 1] = ['leftShift']
    assert.deepEqual(receipts, wanted)
  }
  return { before, after, rounds, result, replies, checkPrefix }
}

test('隔离 ROM 拒绝错误命令后仅执行修订段，声明错误只允许重报，不接受旧路径补救', async () => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const { steps } = fixture(8)
    const corrected = await exercise(client, edges, 8, [
      execute([steps[0], { cmd: 'DETX' }]), execute(steps), finish(['999']), finish(['-1']),
    ])
    assert.deepEqual(corrected.replies.map(r => r.status), ['rejected', 'completed'])
    assert.equal(corrected.replies[0].error.inputSent, false)
    assert.equal(corrected.rounds[1].edges, 0)
    assert.ok(corrected.rounds.slice(2).every(r =>
      r.tools.includes('finish_task') && !r.tools.includes('execute_sequence')))
    assert.equal(corrected.result.verified, true)
    assert.equal(corrected.result.completion, 'complete')
    assert.ok(!corrected.result.answer.includes('999'))
    corrected.checkPrefix(2)
    assert.deepEqual(values(corrected.after), ['-1', '73'])
    assert.deepEqual(corrected.after.paper, corrected.before.paper)
    await inspect(client, true)

    // 原矩阵已录过，第二段重新录入必须拒绝。即使模型伪造裸按键调用也禁止回落。
    const prefix = fixture(11).steps.slice(0, 3)
    const refused = await exercise(client, edges, 11, [
      execute(prefix), execute(prefix), { name: 'press_keys', arguments: { keys: ['backspace'] } },
    ])
    assert.deepEqual(refused.replies.map(r => r.status), ['completed', 'rejected'])
    assert.equal(refused.replies[1].error.inputSent, false)
    assert.equal(refused.result.verified, false)
    refused.checkPrefix(3)
    const [det, original, old] = values(refused.after)
    assert.equal(det, '0')
    assert.deepEqual(matrix(original), cases[11].once[0])
    assert.equal(old, '73')
    assert.deepEqual(refused.after.paper, refused.before.paper)
  })
})

test('隔离 ROM 已打印或已生成后丢回执、部分接收均直接终止，不再向模型索取补救', async () => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    for (const [index, fault] of [[12, { step: 4 }], [13, { step: 2 }], [12, { step: 3, partial: true }]]) {
      const { before, after, result, replies, checkPrefix } = await exercise(client, edges, index,
        [execute(fixture(index).steps)], fault)
      assert.equal(result.verified, false)
      assert.equal(replies.length, 1)
      assert.equal(replies[0].executed, fault.step - 1)
      assert.equal(replies[0].error.inputSent, fault.partial ? true : null)
      assert.equal(replies[0].status, fault.partial ? 'interrupted' : 'unknown')
      assert.equal(result.status, fault.partial ? 'partial' : 'unknown')
      checkPrefix(fault.step)
      if (fault.partial) {
        assert.deepEqual(values(after), ['17', '17', '73'])
        assert.equal(after.device.modifiers, 1)
        assert.deepEqual(after.paper, before.paper)
      } else if (index === 12) {
        assert.deepEqual(values(after), ['289', '17', '73'])
        assert.deepEqual(bytes(after.paper), Buffer.concat([bytes(before.paper), Buffer.from('289\r\n')]))
      } else {
        assert.equal(after.stack.depth, 2)
        assert.ok(expectedStack(cases[index], matrix(values(after)[0])))
        assert.deepEqual(after.paper, before.paper)
      }
      // 末次只接收左移，保留修饰状态结束，不发送任何恢复键。
      if (!fault.partial) await inspect(client, true)
    }
  })
})
