import assert from 'node:assert/strict'
import { test } from 'node:test'
import { feedbackText, language, requestFailure } from '../src/i18n.js'
import { handoffOffer, streamHandoff, streamRun } from '../src/stream.js'
import type { Confirmation, HandoffPayload, StreamEvent } from '../src/types.js'

const ticket = 'd97da27e-5953-4940-8712-a0d2a951b022'
const request = { conversationId: 'chat', language: 'en', ticket, action: 'apply' } satisfies HandoffPayload
const review = {
  type: 'confirmation', kind: 'sequence', handoff: true, id: 'fresh', intent: 'Square',
  goals: ['49'], generations: [], prints: ['49'], preservedDepth: 1, operations: ['PUSH 7', 'SQ', 'PR1'],
} satisfies Confirmation
const done = { type: 'done', result: { answer: 'Declined', verified: false, keys: [], toolCallCount: 0 } }
const sse = (...events: unknown[]) => new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''))

test('allow only a typed single-use offer with a UUID and at least one action', () => {
  const offer = { ticket, apply: false, document: true }
  assert.deepEqual(handoffOffer(offer), offer)
  assert.deepEqual(handoffOffer({ ...offer, apply: true }), { ...offer, apply: true })
  for (const invalid of [null, 'ticket', {}, { ...offer, ticket: 'x' }, { ...offer, apply: 1 },
    { ...offer, document: false }, { ...offer, device: 'foreground' }, { ...offer, document: 'true' }])
    assert.equal(handoffOffer(invalid), undefined)
})

test('restrict the transfer request and require a fresh marked proposal with no automatic replies', async context => {
  let events: unknown[] = [review, done]
  const sent: unknown[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sent.push([url, JSON.parse(String(init.body))])
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    return sse(...events)
  })
  const signal = new AbortController().signal
  const shown: StreamEvent[] = []
  const extra = { ...request, apiKey: 'private', history: ['do not send'], debugLink: false, mode: 'automatic' }
  await streamHandoff(extra, event => shown.push(event), signal, signal)
  assert.deepEqual(sent, [['/api/handoff', request]])
  assert.deepEqual(shown, [review, done])

  const run = (action: HandoffPayload['action'] = 'apply') =>
    streamHandoff({ ...request, action }, event => shown.push(event), signal, signal)
  for (const invalid of [
    { ...review, handoff: undefined }, { ...review, handoff: false }, { ...review, completedSteps: 1 },
    { ...review, generations: undefined }, { ...review, preservedDepth: undefined }, { ...review, operations: [] },
    { type: 'confirmation', id: 'clear', depth: 1, preview: ['5'], expiresAt: Date.now() + 3000 },
  ]) {
    events = [invalid]
    await assert.rejects(run(), { code: 'invalidConfirmation' })
  }
  events = [review]
  await assert.rejects(run('document'), { code: 'invalidConfirmation' })
  assert.equal(shown.length, 2)
  events = [review, { ...review, id: 'extra' }]
  await assert.rejects(run(), { code: 'invalidConfirmation' })
  assert.deepEqual(shown, [review, done, review])
  assert.doesNotMatch(JSON.stringify(sent), /confirm|private|history|automatic/)
})

test('reject marked proposals on ordinary chat streams, including auto-run', async context => {
  const urls: string[] = []
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url)
    return sse(review)
  })
  for (const mode of ['manual', 'automatic'] as const) {
    await assert.rejects(streamRun({ language: 'en', provider: 'openai', intent: 'Square', apiKey: 'test' },
      () => assert.fail('Unexpected proposal'), undefined, { mode, signal: new AbortController().signal }),
    { code: 'invalidConfirmation' })
  }
  assert.deepEqual(urls, ['/api/run', '/api/run'])
})

test('suppress late reviews on stop and distinguish a missing receipt from an expired ticket without echoing it', async context => {
  const controller = new AbortController()
  const stop = { type: 'cancelled', code: 'cancelled', message: '' }
  const replies = [sse(review, stop), sse(review), Response.json({ code: 'handoffExpired', error: ticket }, { status: 409 })]
  const fetch = context.mock.method(globalThis, 'fetch', async () => replies.shift()!)
  const seen: StreamEvent[] = []
  const run = (signal = controller.signal) => streamHandoff(request, event => seen.push(event), controller.signal, signal)
  await run(AbortSignal.abort())
  assert.deepEqual(seen, [stop])
  await assert.rejects(run(), { code: 'handoffUnknown' })
  const problem = await run().then(() => assert.fail('Expected expiry'), err => requestFailure(err, 'runFailed'))
  assert.equal(problem.message, '')
  language.value = 'zh-Hans'
  assert.match(feedbackText(problem), /已无法转交/)
  language.value = 'en'
  assert.match(feedbackText(problem), /no longer available/)
  assert.equal(fetch.mock.callCount(), 3)
})

test('report lost transfer receipts without reposting the request or exposing private error details', async context => {
  const signal = new AbortController().signal
  const errors = [sse({ type: 'error', code: 'handoffExpired', message: ticket }), new Response(null),
    new Response(new ReadableStream({ start(controller) { controller.error(new Error(ticket)) } }))]
  const fetch = context.mock.method(globalThis, 'fetch', async () => errors.shift()!)
  const seen: StreamEvent[] = []
  const run = () => streamHandoff(request, event => seen.push(event), signal, signal)
  await run()
  assert.deepEqual(seen, [{ type: 'error', code: 'handoffExpired', message: '' }])
  await assert.rejects(run(), { code: 'handoffUnknown', message: '' })
  await assert.rejects(run(), { code: 'handoffUnknown', message: '' })
  assert.equal(fetch.mock.callCount(), 3)
})
