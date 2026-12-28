import assert from 'node:assert/strict'
import test from 'node:test'
import { auditedClient, evaluationLog, summarizeEvents } from './metrics.mjs'

test('first-turn manual retrieval keeps only verifiable IDs, pages and usage without an extra model request', () => {
  const events = []
  const log = evaluationLog(events)
  const tool = { id: 'original-handbook', name: 'search_hp50g_manual' }
  const block = { id: 'G277', startPage: 312, endPage: 313 }
  const figure = { imageId: 'a'.repeat(64), blocks: ['G277'], issue: 'image_missing' }
  const summary = {
    format: 'original-v1', model: 'Qwen3-VL-Embedding-2B-8bit (MLX)', mode: 'text',
    issues: ['vector_unavailable', 'image_missing'], hits: ['G277'], blocks: [block],
    figures: [figure], textBytes: 123, imageBytes: 0,
  }
  log.write('tool_start', { ...tool, args: { query: 'private' } })
  log.write('tool_result', { ...tool, durationMs: 12, result: {
    ...summary, apiKey: 'private', blocks: [{ ...block, pdf: '/private.pdf', original: 'private' }],
    figures: [{ ...figure, data: 'private' }], issues: [...summary.issues, 'private'],
  } })
  assert.deepEqual(events[1].handbook, summary)
  assert.doesNotMatch(JSON.stringify(events), /private/)
  const metrics = summarizeEvents(events)
  assert.deepEqual([metrics.requests, metrics.tools, metrics.retrievalMs], [0, 1, 12])
})

test('time model-selected searches and reference pages without saving the request or the document', () => {
  const events = []
  const log = evaluationLog(events)
  for (const [id, mode] of [['call-a', 'vector'], ['call-b', 'reference']]) {
    const tool = { id, phase: 'agent', name: 'search_manual' }
    log.write('tool_start', { ...tool, args: { query: 'private request' } })
    log.write('tool_result', { ...tool, durationMs: 9, result: {
      format: 'original-v1', mode, hits: ['G277'], parts: [{ text: 'private original' }],
      blocks: [{ id: 'G277', pdf: '/private.pdf', startPage: 312, endPage: 313 }],
    } })
  }
  assert.deepEqual(events.filter(e => e.handbook).map(e => e.handbook.mode), ['vector', 'reference'])
  assert.deepEqual(events[3].handbook.blocks, [{ id: 'G277', startPage: 312, endPage: 313 }])
  assert.doesNotMatch(JSON.stringify(events), /private/)
  const metrics = summarizeEvents(events)
  assert.deepEqual([metrics.requests, metrics.tools, metrics.retrievalMs], [0, 2, 18])
  assert.equal(summarizeEvents([]).retrievalMs, 0)
})

test('omit summaries for other tools, name collisions and prior versions and reject invalid values even in allowed fields', () => {
  const events = []
  const log = evaluationLog(events)
  const tool = { id: 'original-handbook', name: 'search_hp50g_manual' }
  const result = { format: 'original-v1', model: '/private', mode: 'private', hits: ['private'],
    blocks: [{ id: 'G277', startPage: 'private', endPage: 314 }], figures: [{ imageId: '/private' }],
    textBytes: 'private', imageBytes: -1 }
  log.write('tool_result', { ...tool, id: 'other', result })
  log.write('tool_result', { ...tool, name: 'other', result })
  log.write('tool_result', { ...tool, result: { ...result, format: 'other' } })
  assert.ok(events.every(event => !('handbook' in event)))
  log.write('tool_result', { ...tool, result })
  assert.deepEqual(events.at(-1).handbook, { format: 'original-v1', model: null, mode: null, hits: [],
    issues: [], blocks: [], figures: [], textBytes: null, imageBytes: null })
  assert.doesNotMatch(JSON.stringify(events), /private/)
})

test('count responses and recoveries across phases, retain usage after truncation errors and exclude transport retries from responses', async () => {
  const events = []
  const log = evaluationLog(events)
  function request(phase, extra, error = false) {
    log.write('model_request', { phase, messages: ['private'] })
    log.write(error ? 'model_error' : 'model_response', {
      phase, durationMs: 20, reasoning: 'private', error: 'private',
      modelMetrics: { responded: true, truncated: false, recovery: false, transportRetries: 0,
        usage: { inputTokens: 20, outputTokens: 3, cachedInputTokens: 0, reasoningTokens: 1, textTokens: 2 }, ...extra },
    })
  }
  request('route', {})
  request('plan', { transportRetries: 1 })
  request('agent', {})
  request('agent', { recovery: true, truncated: true }, true)
  log.write('tool_start', { name: 'search_hp50g_manual' })
  log.write('tool_result', { name: 'search_hp50g_manual', durationMs: 12, result: 'private' })
  const mcp = auditedClient({ callTool: async () => ({ accepted: ['one', 'enter'] }) }, events)
  await mcp.callTool('press_keys', { keys: ['one', 'enter'], token: 'private', sessionID: 'private-session', writeID: 'local' })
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
  assert.deepEqual(m.phases.agent, { requests: 2, responses: 2, ms: 40, truncated: 1,
    inputTokens: 40, cachedInputTokens: 0, outputTokens: 6, reasoningTokens: 2, textTokens: 4 })
  assert.deepEqual([m.inputTokens, m.outputTokens, m.reasoningTokens, m.textTokens, m.cachedInputTokens], [80, 12, 4, 8, 0])
  assert.deepEqual([m.mcpCalls, m.acceptedKeys, m.keys], [1, 2, 1])
  assert.doesNotMatch(JSON.stringify(events), /private/)
  request('resolve', { responded: false, usage: undefined }, true)
  const failed = summarizeEvents(events)
  assert.equal(failed.requests, 5)
  assert.equal(failed.responses, 4)
  assert.equal(failed.inputTokens, null)
  assert.equal(failed.phases.resolve.responses, 0)
  assert.equal(failed.textTokens, null)
  assert.equal(failed.phases.resolve.textTokens, null)
  assert.deepEqual(failed.phases.agent, m.phases.agent)
})

test('keep reported zeros and leave missing answer token counts unknown', () => {
  const m = summarizeEvents([
    { model: 'route' }, { modelResult: 'route', responded: true, truncated: false,
      usage: { outputTokens: 20, reasoningTokens: 12 } },
    { model: 'agent' }, { modelResult: 'agent', responded: true, truncated: true,
      usage: { outputTokens: 12, reasoningTokens: 12, textTokens: 0 } },
  ])
  assert.deepEqual([m.outputTokens, m.reasoningTokens, m.textTokens], [32, 24, null])
  assert.equal(m.phases.route.textTokens, null)
  assert.equal(m.phases.agent.textTokens, 0)
})

test('leave responses, charges and retries unknown for old events without a final record', () => {
  const m = summarizeEvents([{ model: 'agent' }, { modelResult: 'agent' }])
  assert.equal(m.requests, 1)
  assert.deepEqual([m.responses, m.truncated, m.transportRetries, m.recoveries, m.inputTokens], Array(5).fill(null))
})

test('exclude budget rejections from request counts and retain usage totals for completed requests', () => {
  const events = []
  const log = evaluationLog(events)
  log.write('model_request', { phase: 'route' })
  log.write('model_response', { phase: 'route', durationMs: 10, modelMetrics: {
    responded: true, truncated: false, usage: { inputTokens: 5, outputTokens: 4, textTokens: 1, reasoningTokens: 3 },
  } })
  log.write('model_request', { phase: 'plan' })
  log.write('model_error', { phase: 'plan', blocked: 'budget' })
  const m = summarizeEvents(events)
  assert.deepEqual([m.requests, m.responses, m.inputTokens, m.outputTokens, m.textTokens], [1, 1, 5, 4, 1])
  assert.deepEqual(events.at(-1), { blocked: 'budget', phase: 'plan' })
})
