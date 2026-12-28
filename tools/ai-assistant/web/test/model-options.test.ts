import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chatPage } from './chat-page.js'
import { fetchModels, probeModel, streamRun, validConfirmation } from '../src/stream.js'
import type { RunPayload, StreamEvent } from '../src/types.js'

const request = {
  provider: 'openai', language: 'en', model: 'unknown/model:next', protocol: 'responses', apiKey: 'test',
  reasoningEffort: 'medium', stream: false, vision: false, maxOutputTokens: 9000,
  budget: { maxCalls: 1, maxTokens: 12000, timeoutMs: 18000 },
} as const
const supported = { source: 'probe', reasoning: true, tools: true }
const paused = { type: 'confirmation', id: 'p', kind: 'budget', reason: 'calls', calls: 1, tokens: 200, elapsedMs: 5300 }

test('keep provider order and include every returned model even when capability metadata is missing or negative', async context => {
  const catalog = { models: ['unknown-new', request.model, 'legacy'], capabilities: {
    [request.model]: { source: 'metadata', tools: true, reasoning: true, version: '3' },
    legacy: { source: 'metadata', tools: false, reasoning: false },
  } }
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/models')
    assert.equal(new Headers(init.headers).get('X-Mac50g-Client'), 'assistant')
    return Response.json(catalog)
  })
  assert.deepEqual(await fetchModels(request), catalog)
})

test('never run an implicit paid test or send conversation, document or calculator data to a probe', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/models/probe')
    assert.equal(new Headers(init.headers).get('X-Mac50g-Client'), 'assistant')
    assert.equal(init.redirect, 'error')
    assert.deepEqual(JSON.parse(String(init.body)), { ...request, approved: true })
    return Response.json({ capabilities: supported })
  })
  await assert.rejects(probeModel({ ...request, approved: false as never }), { code: 'modelUnverified' })
  assert.equal(fetch.mock.callCount(), 0)
  const withExtraFields = {
    ...request, approved: true as const, intent: 'private', history: [{ role: 'user', content: 'private' }],
    conversationId: 'private', image: 'private', approvalMode: 'automatic',
  }
  assert.deepEqual(await probeModel(withExtraFields), supported)
  assert.equal(fetch.mock.callCount(), 1)
})

test('allow a manually entered model without listing permission and discard capability evidence on configuration changes', async context => {
  const { App, language } = await chatPage(context)
  language.value = 'en'
  const requests: string[] = []
  Object.assign(window, {
    mac50gSettings: { async read() { return { provider: 'openai' } }, async write() {} },
    mac50gCredentials: { async read() { return 'test' }, async write() {} },
  })
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/conversation') return Response.json({})
    requests.push(url)
    const body = JSON.parse(String(init.body))
    for (const [key, value] of Object.entries(request)) assert.deepEqual(body[key], value)
    if (url === '/api/models/probe') return Response.json({ capabilities: supported })
    assert.equal(url, '/api/run')
    assert.equal(body.approved, undefined)
    return Response.json({ code: 'modelUnverified' }, { status: 400 })
  })
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      state.changeModelSettings({
        model: request.model, protocol: request.protocol, stream: false, vision: false,
        reasoningEffort: request.reasoningEffort, budget: request.budget, maxOutputTokens: request.maxOutputTokens,
      })
      assert.deepEqual(requests, [])
      await state.testModel()
      assert.deepEqual(state.capabilities.value, supported)
      assert.equal(await state.onSubmit({ text: 'Draft', files: [] }), false)
      assert.equal(state.messages.value.length, 0)
      state.settings.protocol = 'chat'
      assert.equal(state.capabilities.value, undefined)
      return state
    },
  }))
  assert.deepEqual(requests, ['/api/models/probe', '/api/run'])
  assert.match(html, /Model ID.*unknown\/model:next.*Chat Completions.*Test compatibility.*Task budget/s)
  assert.match(html, /Model capabilities are unverified/)
})

test('budget extensions require user approval even in automatic mode and reject malformed accounting', async context => {
  for (const reason of ['calls', 'time', 'tokens']) assert.ok(validConfirmation({ ...paused, reason, tokensUnknown: true }))
  for (const invalid of [
    { calls: -1 }, { reason: 'unauthorized' }, { tokens: Infinity }, { tokensUnknown: 1 },
    { elapsedMs: -5 }, { approved: true }, { scope: 'other' },
  ]) assert.equal(validConfirmation({ ...paused, ...invalid }), false)
  const events: StreamEvent[] = []
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/run')
    return new Response([paused, { type: 'cancelled' }].map(e => 'data: ' + JSON.stringify(e) + '\n\n').join(''))
  })
  const payload: RunPayload = { ...request, intent: 'Continue' }
  await streamRun(payload, e => events.push(e), undefined, { mode: 'automatic', signal: new AbortController().signal })
  assert.deepEqual(events[0], paused)
})

test('show unknown usage as a reserve and offer a choice to continue or end the task', async context => {
  const { App } = await chatPage(context)
  context.mock.method(globalThis, 'fetch', async () => Response.json({ models: ['test'] }))
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      state.confirmation.value = { ...paused, tokensUnknown: true }
      return state
    },
  }))
  assert.match(html, /Paused at the model call limit.*usage is unknown.*200 tokens including a reserve.*End task.*Add budget and continue/s)
})
