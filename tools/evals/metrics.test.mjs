import assert from 'node:assert/strict'
import test from 'node:test'
import { auditedClient, evaluationLog, summarizeEvents } from './metrics.mjs'

test('跨阶段计算响应和补救，截断即使抛错也保留用量，传输重试不增加响应', async () => {
  const events = []
  const log = evaluationLog(events)
  function request(phase, extra, error = false) {
    log.write('model_request', { phase, messages: ['private'] })
    log.write(error ? 'model_error' : 'model_response', {
      phase, durationMs: 20, reasoning: 'private', error: 'private',
      modelMetrics: { responded: true, truncated: false, recovery: false, transportRetries: 0,
        usage: { inputTokens: 20, outputTokens: 3, cachedInputTokens: 0, reasoningTokens: 1 }, ...extra },
    })
  }
  request('route', {})
  request('plan', { transportRetries: 1 })
  request('agent', {})
  request('agent', { recovery: true, truncated: true }, true)
  log.write('tool_start', { name: 'search_hp50g_manual' })
  log.write('tool_result', { name: 'search_hp50g_manual', durationMs: 12, result: 'private' })
  const mcp = auditedClient({ callTool: async () => ({ accepted: ['one', 'enter'] }) }, events)
  await mcp.callTool('press_keys', { keys: ['one', 'enter'], token: 'private' })
  const m = summarizeEvents(events, { keys: 1, elapsedMs: 100 })
  assert.equal(m.responses, 4)
  assert.equal(m.requests, 4)
  assert.equal(m.transportRetries, 1)
  assert.equal(m.recoveries, 1)
  assert.equal(m.truncated, 1)
  assert.equal(m.modelMs, 80)
  assert.equal(m.elapsedMs, 100)
  assert.equal(m.toolMs, 12)
  assert.equal(m.retrievalMs, 12)
  assert.deepEqual(m.phases.agent, { requests: 2, responses: 2, ms: 40 })
  assert.deepEqual([m.inputTokens, m.outputTokens, m.reasoningTokens, m.cachedInputTokens], [80, 12, 4, 0])
  assert.deepEqual([m.mcpCalls, m.acceptedKeys, m.keys], [1, 2, 1])
  assert.doesNotMatch(JSON.stringify(events), /private/)
  request('resolve', { responded: false, usage: undefined }, true)
  const failed = summarizeEvents(events)
  assert.equal(failed.requests, 5)
  assert.equal(failed.responses, 4)
  assert.equal(failed.inputTokens, null)
  assert.equal(failed.phases.resolve.responses, 0)
})

test('旧事件没有终帧信息时，响应、计费与重试保持未知', () => {
  const m = summarizeEvents([{ model: 'agent' }, { modelResult: 'agent' }])
  assert.equal(m.requests, 1)
  assert.deepEqual([m.responses, m.truncated, m.transportRetries, m.recoveries, m.inputTokens], Array(5).fill(null))
})
