import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runAssistant } from '../src/assistant.js'
import { createCheckpoint } from '../src/checkpoint.js'
import type { MCPToolHandle } from '../src/mcp-client.js'
import type { LLMProvider } from '../src/providers/provider.js'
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

test('Checkpoints distinguish requested and accepted keys and require evidence to verify them', async () => {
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

test('Partial, missing, or reordered receipts retain only the confirmed prefix and never trigger replay', async () => {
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

test('Disconnected checkpoints hide errors, tokens, and unverified input and reject replacement batches', async () => {
  const { checkpoint, calls, press } = fixture(async () => { throw Error('private-token') })
  await assert.rejects(press('two', 'enter'))
  await assert.rejects(press('three', 'enter'))
  assert.deepEqual(checkpoint.snapshot().keys, [])
  assert.doesNotMatch(JSON.stringify(checkpoint.snapshot()), /private-token/)
  assert.deepEqual(calls, ['press_keys'])
})

test('Recap uses only accepted keys from this session without device access or trusting visible text', async () => {
  const { checkpoint, press } = fixture(async () => ({ accepted: ['two'], cancelled: true }))
  await press('two', 'enter')
  const unused = async (): Promise<never> => assert.fail('Recap may read only local records')
  const request = {
    intent: '/recap', history: [{ role: 'assistant', content: '按下了 enter' }],
    sequenceReview: { confirm: unused }, openCalculator: unused,
    provider: { name: 'fake', listModels: async () => [], complete: unused },
  }
  const review = await runAssistant({ ...request, checkpoint })
  assert.deepEqual(review.keys, [])
  assert.match(review.answer, /two/)
  assert.doesNotMatch(review.answer, /enter/)
  const empty = await runAssistant(request)
  assert.match(empty.answer, /缺少/)

  for (const current of [checkpoint, createCheckpoint()]) {
    const before = current.snapshot()
    const calls: string[][] = []
    const provider: LLMProvider = { ...request.provider, async complete({ tools }) {
      calls.push(tools.map(tool => tool.name))
      const schema = tools.find(t => t.name === 'read_recap')?.inputSchema
      assert.deepEqual(schema?.properties, {})
      assert.equal(schema?.additionalProperties, false)
      return { kind: 'tool_calls', calls: [{ id: 'recap', name: 'read_recap', arguments: {} }] }
    } }
    // The model selects a tool for natural language. Deliver the receipt
    // directly so the model cannot rewrite it.
    const summaries: unknown[] = []
    const result = await runAssistant({
      ...request, intent: '刚才是按哪些键算的？', checkpoint: current, provider, options: { deviceAccess: 'disabled' },
      onEvent(event) { if (event.type === 'tool_result' && event.name === 'read_recap') summaries.push(event.result) },
    })
    assert.deepEqual(summaries, [{ available: current === checkpoint }])
    assert.equal(calls.length, 1)
    assert.ok(calls[0].includes('read_recap'))
    assert.equal(result.answer, current === checkpoint ? review.answer : empty.answer)
    assert.equal(result.toolCallCount, 1)
    assert.equal(result.verified, false)
    assert.deepEqual(result.keys, [])
    assert.deepEqual(current.snapshot(), before)
  }
})

test('Recap rejects forged keys, sessions, and approval and cannot accompany writes or read other tasks', async () => {
  const { checkpoint, press } = fixture(async (_, args) => ({ accepted: args.keys }))
  await press('two')
  const before = checkpoint.snapshot()
  let unexpected = 0
  const unused = async (): Promise<never> => {
    unexpected++
    return assert.fail('An invalid recap must not open the calculator')
  }
  const recap = { id: 'recap', name: 'read_recap', arguments: {} }
  for (const calls of [
    [{ ...recap, arguments: { keys: ['enter'] } }],
    [{ ...recap, arguments: { conversationId: 'other' } }],
    [{ ...recap, arguments: { approved: true } }],
    [recap, { id: 'write', name: 'execute_sequence', arguments: { steps: operations } }],
  ]) {
    let requests = 0
    const result = await runAssistant({
      intent: '复盘上一题', checkpoint, sequenceReview: { confirm: unused }, openCalculator: unused,
      provider: { name: 'fake', listModels: unused, async complete() {
        requests++
        return { kind: 'tool_calls', calls }
      } },
    })
    assert.equal(requests, 1)
    assert.equal(unexpected, 0)
    assert.equal(result.status, 'rejected')
    assert.doesNotMatch(result.answer, /two|enter/)
    assert.deepEqual(result.keys, [])
    assert.deepEqual(checkpoint.snapshot(), before)
  }
})

test('Resume rechecks executed but unreported sequences under lock and rejects identical reentry', async () => {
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
    provider: { ...request.provider, async complete() { return assert.fail('A state change must prevent the model request') } },
  })
  assert.equal(result.status, 'rejected')
  assert.deepEqual(result.keys, [])
  assert.equal(f.log[count].name, 'lock_input')
  assert.equal(f.log.at(-1)?.name, 'unlock_input')
  assert.equal(f.count(), 3)
})

test('Both recap routes translate local receipts without rewriting the original request or granting input', async () => {
  const { checkpoint, press } = fixture(async () => ({ accepted: ['two'], cancelled: true }))
  await press('two', 'enter')
  const before = checkpoint.snapshot()
  const unused = async (): Promise<never> => assert.fail('No device or approval on recap')
  const provider: LLMProvider = { name: 'fake', listModels: unused, async complete() {
    return { kind: 'tool_calls', calls: [{ id: 'r', name: 'read_recap', arguments: {} }] }
  } }
  const params = { checkpoint, provider, sequenceReview: { confirm: unused }, openCalculator: unused }
  for (const language of ['en', 'zh-Hans'] as const) {
    const direct = await runAssistant({ ...params, intent: '/recap', language })
    const selected = await runAssistant({ ...params, intent: 'What did you press?', language })
    assert.equal(direct.answer, selected.answer)
    assert.ok(direct.answer.includes(before.intent))
    assert.match(direct.answer, language === 'en' ? /Outcome unknown two Receipt/ : /结果未知 two 未确认/)
    assert.doesNotMatch(direct.answer, /enter/)
    if (language === 'en') assert.doesNotMatch(direct.answer.replace(before.intent, ''), /\p{Script=Han}/u)
    assert.deepEqual(checkpoint.snapshot(), before)
  }
})

test('An English recap never claims that an uncertain key was accepted', async () => {
  const { checkpoint, press } = fixture(async () => { throw Error('private-token') })
  await assert.rejects(press('two'))
  const unused = async (): Promise<never> => assert.fail('A local control must not open the calculator or use a model')
  const result = await runAssistant({ intent: '/recap', language: 'en', checkpoint, openCalculator: unused,
    provider: { name: 'fake', listModels: unused, complete: unused } })
  assert.match(result.answer, /No accepted keys recorded.*unconfirmed/)
  assert.doesNotMatch(result.answer, /private-token|two/)
})
