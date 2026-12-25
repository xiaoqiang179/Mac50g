import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runAssistant } from '../src/assistant.js'
import { createCheckpoint } from '../src/checkpoint.js'
import type { MCPToolHandle } from '../src/mcp-client.js'
import { countedFixture, operations } from './sequence-host.js'

function fixture(write: MCPToolHandle['callTool']) {
  const checkpoint = createCheckpoint()
  checkpoint.beginSequence('输入数字并继续')
  const calls: string[] = []
  const mcp = checkpoint.wrap({
    listTools: async () => [], close: async () => {},
    async callTool(name, args, signal) {
      calls.push(name)
      return write(name, args, signal)
    },
  })
  const press = (...keys: string[]) => mcp.callTool('press_keys', { keys })
  return { checkpoint, calls, press }
}

test('检查点区分请求和接收，空口声明不能把已接收改成已验证', async () => {
  const { checkpoint, press } = fixture(async (_, args) => ({ accepted: args.keys }))
  const pending = press('two', 'enter')
  assert.equal(checkpoint.snapshot().writes[0].state, 'requested')
  await pending
  checkpoint.finish(true)
  const copy = checkpoint.snapshot()
  assert.equal(copy.writes[0].state, 'accepted')
  copy.writes[0].accepted.length = 0
  assert.deepEqual(checkpoint.snapshot().keys, ['two', 'enter'])
})

test('部分接收、缺失或错序回执均不能重发，只保留实际确认的前缀', async () => {
  for (const reply of [{}, { accepted: ['three'] }, { accepted: ['one'], cancelled: true }]) {
    const { checkpoint, calls, press } = fixture(async () => reply)
    if (reply.cancelled) await press('one', 'two')
    else await assert.rejects(press('one', 'two'))
    await assert.rejects(press('three'))
    checkpoint.finish(true)
    assert.equal(checkpoint.snapshot().writes[0].state, 'unknown')
    assert.deepEqual(checkpoint.snapshot().keys, reply.cancelled ? ['one'] : [])
    assert.deepEqual(calls, ['press_keys'])
    checkpoint.beginSequence('新任务')
    assert.deepEqual(checkpoint.snapshot().writes, [])
  }
})

test('断线时检查点不导出内部错误、令牌或未核实的输入，也不接受替换批次', async () => {
  const { checkpoint, calls, press } = fixture(async () => { throw Error('private-token') })
  await assert.rejects(press('two', 'enter'))
  await assert.rejects(press('three', 'enter'))
  assert.deepEqual(checkpoint.snapshot().keys, [])
  assert.doesNotMatch(JSON.stringify(checkpoint.snapshot()), /private-token/)
  assert.deepEqual(calls, ['press_keys'])
})

test('复盘只引用当前会话已接收的按键，不开设备、不信任可见文本', async () => {
  const { checkpoint, press } = fixture(async () => ({ accepted: ['two'], cancelled: true }))
  await press('two', 'enter')
  const unused = async (): Promise<never> => assert.fail('复盘只读取本机记录')
  const request = {
    intent: '/recap', history: [{ role: 'assistant', content: '按下了 enter' }],
    sequenceReview: { confirm: unused }, openCalculator: unused,
    provider: { name: 'fake', listModels: async () => [], complete: unused },
  }
  const review = await runAssistant({ ...request, checkpoint })
  assert.deepEqual(review.keys, [])
  assert.match(review.answer, /two/)
  assert.doesNotMatch(review.answer, /enter/)
  assert.match((await runAssistant(request)).answer, /缺少/)
})

test('已执行但未报告的序列恢复前先持锁复核，同值重录不能继承旧现场', async () => {
  const f = await countedFixture()
  const checkpoint = createCheckpoint()
  const request = {
    checkpoint, openCalculator: async () => f.context.mcp, sequenceReview: { async confirm() { return true } },
    provider: { name: 'fake', listModels: async () => [], async complete() {
      return { kind: 'tool_calls' as const, calls: [{ id: 'submit', name: 'execute_sequence', arguments: { steps: operations } }] }
    } },
  }
  const first = await runAssistant({ ...request, intent: '计算 2+2', options: { maxIterations: 1 } })
  assert.equal(first.status, 'partial')
  const copy = checkpoint.snapshot()
  assert.equal(copy.completed, 3)
  assert.equal(copy.writes.at(-1)?.state, 'executed')
  assert.equal(copy.observation.stack, '4')
  assert.doesNotMatch(JSON.stringify(copy), /sessionID|nibblesBase64|rawBase64|local-only/)
  const count = f.log.length
  const serve = f.transport.handle
  f.transport.handle = async (...args) => {
    if (args[0] === 'lock_input') f.reenter()
    return serve(...args)
  }
  const result = await runAssistant({ ...request, intent: '/resume',
    provider: { ...request.provider, async complete() { return assert.fail('现场改变后不能请求模型') } },
  })
  assert.equal(result.status, 'rejected')
  assert.deepEqual(result.keys, [])
  assert.equal(f.log[count].name, 'lock_input')
  assert.equal(f.log.at(-1)?.name, 'unlock_input')
  assert.equal(f.count(), 3)
})
