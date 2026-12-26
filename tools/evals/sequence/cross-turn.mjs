// 只在 withHost 私有进程里旁录。每轮重建脚本模型，唯一保留的本地上下文是该对话的检查点。
import assert from 'node:assert/strict'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { emptyHandbook } from '../../packages/mac50g-agent/dist/src/handbook-content.js'
import { entryKeys } from '../../packages/mac50g-agent/dist/src/rpn-entry.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { edgeList, inspect, taps, unlocked } from './trial-device.mjs'
import { finishArgs } from './finish-fixture.mjs'

export const limits = { maxDepth: 10, maxElements: 100, maxKeys: 256 }
export const values = observation => observation.stack.levels.map(v => v.value)
export const cmd = name => ({ cmd: name })
const shortcuts = {
  DUP: ['enter'], SWAP: ['right'], SQ: ['leftShift', 'squareRoot'], '*': ['multiply'],
  '17': ['one', 'seven', 'enter'], '73': ['seven', 'three', 'enter'],
}
const keysOf = ({ cmd, push }) => shortcuts[cmd ?? push] ?? entryKeys(cmd ?? push)

export function squareTrial(revision) {
  const intent = '输入 73 再求平方'
  const inputs = [{ value: '73' }]
  return { revision, ready: true, task: { permit: { ...limits, intent, inputs },
    goals: [{ cmd: 'SQ', args: [{ input: 1 }] }] } }
}

export function conversation(client, edges) {
  const checkpoint = createCheckpoint()
  const seen = new Set()

  async function turn(trial, { resume, steps = [], claim, prints = 0, cancel, lose } = {}) {
    const before = await inspect(client)
    const start = edgeList(edges).length
    const controller = new AbortController()
    const requests = [], replies = [], rounds = [], writes = []
    const expected = steps.map(keysOf)
    let dropped
    const mcp = {
      listTools: signal => client.listTools(signal),
      async close() { throw Error('测试会话由宿主统一关闭') },
      async callTool(name, args, signal) {
        if (name === 'press_keys') {
          requests.push(args.keys)
          writes.push(args.writeID)
        }
        const response = await client.callTool(name, args, signal)
        if (name === 'press_keys' && lose && requests.length === steps.length) {
          // 先观察 ROM 已生效的最后一步再模拟丢包。独立旁录不把证据补交给执行器。
          dropped = await readSequenceSnapshot({
            callTool: (tool, params, stop) => client.callTool(tool,
              tool === 'read_stack_snapshot' ? { ...params, token: args.token } : params, stop),
          }, { sessionID: before.device.sessionID, timeoutMs: 10_000 })
          throw Error('测试丢弃已生效步骤的回执')
        }
        return response
      },
    }
    const provider = {
      name: 'script', model: 'cross-turn',
      async complete({ messages, tools }) {
        await unlocked(client)
        const names = tools.map(t => t.name)
        rounds.push(names)
        assert.ok(!names.some(name => ['press_keys', 'hold_key', 'execute_plan'].includes(name)))
        const text = JSON.stringify(messages)
        assert.doesNotMatch(text, /nibblesBase64|rawBase64|sessionID|inputRevision|writeID|lastWriteID/)
        assert.ok(![...seen, ...writes].some(id => id && text.includes(id)), '本机批次标识不能传给模型')
        if (resume && rounds.length === 1) {
          assert.ok(text.includes(trial.task.permit.intent), '恢复前须向模型重述原题')
          assert.ok(text.includes(before.frame.lcd.data), '恢复前须重新读取当前 LCD')
        }
        if (cancel && rounds.length === 2) {
          // 已有完整回执，下一段尚未提交，模拟用户在模型复核时按停止。
          controller.abort()
          controller.signal.throwIfAborted()
        }
        const submit = steps.length && rounds.length === 1
        const name = submit ? 'execute_sequence' : 'finish_task'
        assert.ok(names.includes(name), '缺少允许的操作 ' + name)
        if (!submit) {
          assert.ok(claim, '不能向模型请求额外的补救')
          assert.ok(!names.includes('execute_sequence'), '已完成的目标不能再次操作计算器')
        }
        return { kind: 'tool_calls', calls: [{ id: 'call-' + rounds.length, name,
          arguments: submit ? { steps } : finishArgs(claim, prints) }] }
      },
    }
    const request = runAssistant({
      intent: resume ? '/resume' : trial.task.permit.intent,
      provider, checkpoint, sequenceTrial: trial, signal: controller.signal,
      lookupHandbook: async () => emptyHandbook(['db_missing']), openCalculator: async () => mcp,
      options: { vision: true, maxIterations: (steps.length && !claim && !cancel && !lose) ? 1 : 3 },
      onEvent(event) {
        if (event.type === 'tool_result' && event.name === 'execute_sequence') replies.push(event.result)
      },
    })
    let result
    if (cancel) {
      await assert.rejects(request, { reason: 'cancelled', keys: expected.flat() })
    } else {
      result = await request
      if (claim) {
        assert.ok(result.verified, result.answer)
        assert.equal(result.completion, 'complete')
      } else assert.equal(result.verified, false)
      if (!lose) assert.deepEqual(result.keys, expected.flat(), result.answer)
    }
    assert.equal(rounds.length, Number(steps.length > 0) + Number(!!claim || !!cancel), result?.answer)
    assert.equal(replies.length, Number(steps.length > 0))
    assert.deepEqual(requests, expected)
    assert.deepEqual(edgeList(edges).slice(start), taps(expected.flat()))
    const after = await inspect(client)
    assert.equal(after.device.sessionID, before.device.sessionID)
    assert.equal(after.device.inputRevision, before.device.inputRevision + expected.flat().length)
    for (const id of writes) {
      assert.ok(typeof id === 'string' && id.length > 0 && !seen.has(id), '每一批提交都应有独立标识')
      seen.add(id)
    }
    assert.equal(after.device.lastWriteID, writes.at(-1) ?? before.device.lastWriteID)
    assert.equal(after.paper.paperID, before.paper.paperID)
    if (lose) {
      assert.ok(dropped && !dropped.issue)
      assert.deepEqual(dropped.stack, after.stack)
      assert.deepEqual(dropped.paper, after.paper)
      assert.equal(result.status, 'unknown')
      assert.equal(replies[0].error.inputSent, null)
      assert.equal(replies[0].executed, steps.length - 1)
    } else if (steps.length) {
      assert.equal(replies[0].status, 'completed')
      assert.deepEqual(replies[0].stack, after.stack)
    } else {
      assert.deepEqual(after.identities, before.identities)
      assert.deepEqual(after.paper, before.paper)
    }
    return after
  }

  return { checkpoint, turn }
}
