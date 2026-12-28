import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chatPage } from './chat-page.js'
import { streamRun, validConfirmation } from '../src/stream.js'
import type { RunPayload, StreamEvent } from '../src/types.js'

const payload: RunPayload = { language: 'en', provider: 'openai', apiKey: 'test', intent: 'Calculate' }
const task = { type: 'confirmation', kind: 'task', id: 'task-id', intent: payload.intent, scope: 'Operate the calculator', highImpact: false }
const impact = { ...task, id: 'impact-id', highImpact: true }
const clear = { type: 'confirmation', id: 'clear-id', depth: 1, preview: ['8'], expiresAt: 1000 }
const stop = { type: 'cancelled', message: 'Stopped' }
const frame = (event: object) => 'data: ' + JSON.stringify(event) + '\n\n'

test('accept task scope only from complete host proposals and reject obsolete handoff requests', () => {
  assert.ok(validConfirmation(task))
  assert.ok(validConfirmation(impact))
  for (const candidate of [
    { ...task, scope: '' }, { ...task, highImpact: undefined }, { ...task, highImpact: 'false' },
    { ...task, approved: true }, { ...task, handoff: true }, { ...task, intent: null },
    { ...task, operations: ['SQ'] }, { ...task, ticket: 'stale' },
    { type: 'confirmation', kind: 'sequence', handoff: true, id: 'fresh', intent: 'Square',
      operations: ['SQ'], goals: ['SQ'], prints: [], generations: [], preservedDepth: 0 },
  ]) assert.equal(validConfirmation(candidate), false)
})

test('auto-run ordinary tasks only and never let progress or private reasoning authorize an action', async context => {
  const events: StreamEvent[] = []
  const sent: unknown[] = []
  const progress = { type: 'progress', current: 'Inspect', completed: [], pending: ['Run'], waiting: 'Approval' }
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/run') return new Response([
      { type: 'reasoning_delta', text: 'private' }, { ...progress, completed: 'malformed' }, progress, task, impact, clear, stop,
    ].map(frame).join(''))
    assert.equal(url, '/api/confirm')
    sent.push(JSON.parse(String(init.body)))
    return new Response(null)
  })
  await streamRun(payload, e => events.push(e), undefined, { mode: 'automatic', signal: new AbortController().signal })
  assert.deepEqual(sent, [{ id: 'task-id', approved: true, source: 'automatic' }])
  assert.deepEqual(events, [progress, impact, clear, stop])
  events.length = 0
  await streamRun(payload, e => events.push(e))
  assert.deepEqual(events, [progress, task, impact, clear, stop])
})

test('render a revised plan and escape both the task and its scope without exposing private deltas', async context => {
  const { App } = await chatPage(context)
  const events = [
    { type: 'progress', current: 'outdated', completed: [], pending: [] },
    { type: 'reasoning_delta', text: 'private' },
    { type: 'progress', current: '<button>Run</button>', completed: ['Read'], pending: ['Check'], waiting: 'Printer' },
    { ...impact, scope: '<button>Remove</button>' },
  ]
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      context.mock.method(globalThis, 'fetch', async () => Response.json({ models: ['test'] }))
      const state = App.setup(props, ctx)
      const message = { role: 'assistant', text: '', activity: [], id: 'test' }
      for (const event of events) state.handleEvent(message, event)
      state.messages.value = [message]
      return state
    },
  }))
  assert.match(html, /Read.*&lt;button&gt;Run.*Printer.*Check.*Calculate.*&lt;button&gt;Remove.*Allow this action once/s)
  assert.doesNotMatch(html, /outdated|private|<button>Remove/)
})

test('takeover revokes auto-approval, cancels the run and ignores late proposals and replies', async context => {
  const { App } = await chatPage(context)
  Object.assign(window, {
    mac50gSettings: { async read() { return { provider: 'openai', model: 'test' } }, async write() {} },
    mac50gCredentials: { async read() { return 'test' }, async write() {} },
  })
  const urls: string[] = []
  let reply: ReadableStreamDefaultController<Uint8Array>
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/api/conversation') return Response.json({})
    if (url === '/api/models') return Response.json({ models: ['test'] })
    urls.push(url)
    if (url === '/api/run') return new Response(new ReadableStream({ start(controller) { reply = controller } }))
    return new Response(null)
  })
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      state.approvalMode.value = 'automatic'
      const pending = state.onSubmit({ text: 'Graph', files: [] })
      await setImmediate()
      reply.enqueue(new TextEncoder().encode(frame(impact)))
      await setImmediate()
      assert.equal(state.confirmation.value.id, impact.id)
      window.dispatchEvent(new Event('mac50g-takeover'))
      assert.equal(state.confirmation.value, undefined)
      assert.equal(state.approvalMode.value, 'manual')
      reply.enqueue(new TextEncoder().encode(frame(task) + frame({ type: 'done', result: { answer: 'late reply' } })))
      reply.close()
      await pending
      return state
    },
  }))
  assert.deepEqual(urls, ['/api/run', '/api/cancel'])
  assert.match(html, /Takeover requested/)
  assert.doesNotMatch(html, /late reply/)
})
