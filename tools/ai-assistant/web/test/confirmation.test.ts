import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { sendConfirmation, streamRun, validConfirmation } from '../src/stream.js'
import type { Confirmation, RunPayload, StreamEvent } from '../src/types.js'

const clear = {
  type: 'confirmation', id: 'c-1', depth: 2, preview: ['3', '8'], expiresAt: Date.now() + 30000,
} satisfies Confirmation
const review = {
  type: 'confirmation', id: 's-1', kind: 'sequence', intent: '原题 <button>确认</button>\n补充条件',
  operations: ['PUSH 7', 'PR1', 'SQ', 'PR1'], goals: ['SQ(7)'], prints: ['7', 'SQ(7)'],
} satisfies Confirmation
const wakeReview = { ...review, wake: true as const } satisfies Confirmation
const randomReview = {
  ...wakeReview, id: 's-2', preservedDepth: 6,
  operations: ['PUSH {2 3}', 'RANM', 'PR1', 'PR1', 'RAND'],
  goals: ['RAND()#2', 'RANM({2 3})#1'], prints: ['RANM({2 3})#1', 'RANM({2 3})#1'],
  generations: ['RANM({2 3})#1', 'RAND()#2'],
} satisfies Confirmation
const additional = {
  ...review, id: 's-3', completedSteps: 4, preservedDepth: 2,
  operations: ['RAND', 'PR1'], goals: ['RAND()#1', 'SQ(7)'], prints: ['RAND()#1'], generations: ['RAND()#1'],
} satisfies Confirmation
const payload: RunPayload = { language: 'zh-Hans', intent: review.intent, provider: 'deepseek', apiKey: 'test' }

test('show controls only for complete clear or sequence proposals and reject unknown fields, mixed types and oversized plans', () => {
  for (const event of [clear, review, { ...review, prints: [] }, { ...review, goals: [] }]) {
    assert.ok(validConfirmation(event))
  }
  for (const event of [
    null, {}, { ...clear, kind: 'sequence' }, { ...review, kind: 'other' }, { ...review, approved: true },
    { ...clear, ...review }, { ...clear, depth: 0 }, { ...clear, preview: ['3'] }, { ...review, id: '' },
    { ...review, intent: ' ' }, { ...review, operations: [] }, { ...review, operations: Array(25).fill('DUP') },
    { ...review, operations: ['A'.repeat(8192)] }, { ...review, goals: [''] }, { ...review, goals: [], prints: [] },
    { ...review, prints: [{ target: '1' }] }, { ...review, prints: undefined },
  ]) assert.equal(validConfirmation(event), false)
})

function sse(...events: unknown[]) {
  return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''))
}

test('auto-approve only this turn’s sequences and follow-ups and require manual approval for clearing and the next default request', async context => {
  const cancelled = { type: 'cancelled', message: 'Stopped' }
  const received: StreamEvent[] = []
  const sent: unknown[] = []
  const approval = { mode: 'automatic' as const, signal: new AbortController().signal }
  let run = 0
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    if (url === '/api/run') {
      assert.deepEqual(body, payload)
      return [sse(randomReview, additional, cancelled), sse(clear, cancelled), sse(review, cancelled)][run++]
    }
    assert.equal(url, '/api/confirm')
    assert.equal(init.signal, approval.signal)
    sent.push(body)
    return new Response(null, { status: 200 })
  })
  const show = (event: StreamEvent) => received.push(event)
  await streamRun(payload, show, undefined, approval)
  assert.deepEqual(received, [cancelled])
  await streamRun(payload, show, undefined, approval)
  await streamRun(payload, show)
  assert.deepEqual(received, [cancelled, clear, cancelled, review, cancelled])
  assert.deepEqual(sent, [randomReview, additional].map(({ id }) => ({ id, approved: true, source: 'automatic' })))
})

test('a final answer closes automatic approval, and provisional text alone never closes the turn', async context => {
  const provisional = { type: 'answer_delta', text: 'Unconfirmed' }
  const done = { type: 'done', result: { answerDelivered: true, status: 'answered', answer: 'No input.', keys: [],
    verified: false, toolCallCount: 0 } }
  const replies = [sse(provisional, done, randomReview, done), sse(provisional)]
  const received: StreamEvent[] = []
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/run')
    return replies.shift()!
  })
  const run = () => streamRun(payload, event => received.push(event), undefined,
    { mode: 'automatic', signal: new AbortController().signal })
  await run()
  assert.deepEqual(received, [done])
  await assert.rejects(run(), { code: 'noStream' })
  assert.deepEqual(received, [done])
})

test('stop automatic approval on invalid proposals, duplicate IDs, cancellation or confirmation failure without retry or manual fallback', async context => {
  let events: unknown[]
  let failure = false
  const ids: string[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/run') return sse(...events)
    assert.equal(url, '/api/confirm')
    ids.push(JSON.parse(String(init.body)).id)
    return new Response(null, { status: failure ? 409 : 200 })
  })
  const run = (signal?: AbortSignal) => streamRun(payload, () => assert.fail('Unexpected confirmation card'), signal,
    { mode: 'automatic', signal: new AbortController().signal })
  events = [{ ...randomReview, preservedDepth: -1 }]
  await assert.rejects(run(), { code: 'invalidConfirmation' })
  events = [randomReview]
  await assert.rejects(run(AbortSignal.abort()), { name: 'AbortError' })
  assert.deepEqual(ids, [])
  events = [randomReview, randomReview]
  await assert.rejects(run(), { code: 'invalidConfirmation' })
  assert.deepEqual(ids, [randomReview.id])
  failure = true
  events = [additional, randomReview]
  await assert.rejects(run(), { code: 'invalidConfirmation' })
  assert.deepEqual(ids, [randomReview.id, additional.id])
})

test('revoke automatic approval on stop, ignore late proposals and retain the host cancellation receipt', async context => {
  const stopped = { type: 'cancelled', code: 'cancelled', message: '已停止' }
  const received: StreamEvent[] = []
  const approvals = new AbortController()
  const sent: string[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/run') return sse(randomReview, additional, clear, stopped)
    sent.push(JSON.parse(String(init.body)).id)
    // Stop during the first confirmation. A follow-up must not receive approval.
    approvals.abort()
    init.signal?.throwIfAborted()
    return new Response(null, { status: 200 })
  })
  await streamRun(payload, e => received.push(e), undefined, { mode: 'automatic', signal: approvals.signal })
  assert.deepEqual(sent, [randomReview.id])
  assert.deepEqual(received, [stopped])
})

test('require both the output list and original stack depth and reject partial, oversized or private confirmation payloads', async context => {
  assert.ok(validConfirmation({ ...review, generations: [], preservedDepth: 0 }))
  assert.ok(validConfirmation({ ...review, generations: [], preservedDepth: 255 }))
  for (const event of [
    { ...clear, generations: [], preservedDepth: 0 },
    { ...review, generations: [] }, { ...review, preservedDepth: 0 },
    { ...randomReview, token: 'private' }, { ...randomReview, generations: [' '] },
    { ...randomReview, generations: [null] }, { ...randomReview, generations: [{ cmd: 'RAND' }] },
    { ...randomReview, generations: Array(4).fill('RAND') }, { ...randomReview, generations: ['A'.repeat(8192)] },
    ...[null, '1', -1, 1.5, 255, 257, undefined].map(preservedDepth => ({ ...randomReview, preservedDepth })),
  ]) assert.equal(validConfirmation(event), false)
  const received: StreamEvent[] = []
  context.mock.method(globalThis, 'fetch', async () =>
    sse(review, randomReview, { ...randomReview, id: 's-3', generations: undefined }))
  await assert.rejects(streamRun(payload, e => received.push(e)), { code: 'invalidConfirmation' })
  assert.deepEqual(received, [review, randomReview])
})

test('enforce the 24-step task limit for follow-ups and reject power-on, legacy proposals and invalid completed counts', async context => {
  assert.ok(validConfirmation({ ...additional, completedSteps: 1 }))
  assert.ok(validConfirmation({ ...additional, completedSteps: 22 }))
  assert.ok(validConfirmation({ ...additional, completedSteps: 23, operations: ['PR1'], generations: [] }))
  assert.ok(validConfirmation({ ...additional, operations: ['DROP'], generations: [], prints: [], goals: [] }))
  for (const event of [
    { ...clear, completedSteps: 1 }, { ...review, completedSteps: 1 }, { ...additional, wake: true },
    ...[0, -1, 1.5, 23, 24, '2', null, undefined].map(completedSteps => ({ ...additional, completedSteps })),
  ]) assert.equal(validConfirmation(event), false)
  const received: StreamEvent[] = []
  context.mock.method(globalThis, 'fetch', async () => sse(review, additional, { ...additional, id: 's-4', wake: true }))
  await assert.rejects(streamRun(payload, e => received.push(e)), { code: 'invalidConfirmation' })
  assert.deepEqual(received, [review, additional])
})

test('accept wake=true only for sequences, preserve all 24 steps and abort approval on malformed events', async context => {
  assert.equal(validConfirmation({ ...clear, wake: true }), false)
  for (const wake of [false, null, undefined, 1, 'true']) assert.equal(validConfirmation({ ...review, wake }), false)
  const full = { ...wakeReview, operations: Array(24).fill('DUP') }
  const received: StreamEvent[] = []
  context.mock.method(globalThis, 'fetch', async () => sse(full, { ...review, id: 's-2', wake: false }))
  await assert.rejects(streamRun(payload, e => received.push(e)), { code: 'invalidConfirmation' })
  assert.deepEqual(received, [full])
})

test('separate confirmation from execution parameters, reject duplicate requests and never retry expired IDs', async context => {
  const sent: unknown[] = []
  const received: StreamEvent[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/run') return sse(review, review)
    assert.equal(url, '/api/confirm')
    assert.equal(init.method, 'POST')
    sent.push(JSON.parse(String(init.body)))
    return new Response(null, { status: sent.length === 3 ? 409 : 200 })
  })
  await assert.rejects(streamRun(payload, e => received.push(e)), { code: 'invalidConfirmation' })
  assert.deepEqual(received, [review])
  assert.deepEqual(sent, [])
  await sendConfirmation(review.id, false)
  await sendConfirmation(clear.id, true)
  await assert.rejects(sendConfirmation(review.id, true), { code: 'invalidConfirmation' })
  assert.deepEqual(sent, [{ id: review.id, approved: false }, { id: clear.id, approved: true },
    { id: review.id, approved: true }])
})

test('render operations, stack levels and print copies in order, escape the request and keep the clear-stack control', async () => {
  // Render the Vue template to check layout and escaping without starting HTTP or connecting to a calculator.
  const server = await createServer({
    root: fileURLToPath(new URL('../../../', import.meta.url)), configFile: false, plugins: [vue()],
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  try {
    const { default: Panel } = await server.ssrLoadModule('/src/components/ConfirmationPanel.vue')
    const { language } = await server.ssrLoadModule('/src/i18n.ts')
    const render = (confirmation: Confirmation) => renderToString(h(Panel, { confirmation }))
    language.value = 'zh-Hans'
    const html = await render(review)
    assert.match(html, /共 4 步，打印 2 份/)
    assert.match(html, /原题 &lt;button&gt;确认&lt;\/button&gt;\n补充条件/)
    assert.equal(html.match(/<button/g)?.length, 2)
    assert.match(html, /拒绝执行.*仅执行本次/s)
    assert.doesNotMatch(html, /清栈|按一次 ON|随机生成|保留原栈/)
    const wake = await render(wakeReview)
    assert.match(wake, /共 4 步，打印 2 份.*确认后，助手会先按一次 ON 开机，核实主栈和纸带后才执行以下步骤。.*请求原文/s)
    for (const panel of [html, wake]) {
      assert.deepEqual([...panel.matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map(m => m[1]),
        [...review.operations, ...review.goals, ...review.prints])
    }
    const random = await render(randomReview)
    assert.match(random, /共 5 步，打印 2 份.*随机生成 2 次.*保留原栈全部 6 层，值和顺序不变。.*按一次 ON/s)
    assert.match(random, /操作顺序.*新增栈层，从栈顶起.*打印顺序，每项一份.*随机生成顺序/s)
    assert.deepEqual([...random.matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map(m => m[1]),
      [...randomReview.operations, ...randomReview.goals, ...randomReview.prints, ...randomReview.generations])
    const empty = { ...review, generations: [], preservedDepth: 0 }
    assert.match(await render(empty), /随机生成 0 次.*原栈为空（0 层）。.*随机生成顺序.*无/s)
    const extra = await render(additional)
    assert.match(extra, /已完成 4 步，本次只执行下列补充操作。结果层按整题展示。.*新增 2 步，打印 1 份.*随机生成 1 次.*保留原栈全部 2 层.*整题结果层，从栈顶起/s)
    assert.doesNotMatch(extra, /按一次 ON|新增栈层|PUSH 7/)
    assert.deepEqual([...extra.matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map(m => m[1]),
      [...additional.operations, ...additional.goals, ...additional.prints, ...additional.generations])
    assert.match(await render(clear), /从栈顶起为 3 · 8.*保留原栈.*确认清栈/s)
    language.value = 'en'
    const text = await render({ ...review, prints: [] })
    assert.match(text, /Steps 4 · Prints 0.*Your request.*Steps in order.*New stack levels.*Print order.*None.*Decline.*Run once/s)
    assert.doesNotMatch(text, /press ON|Random draws|original stack/)
    assert.match(await render(randomReview), /Prints 2.*Random draws 2.*original stack unchanged \(depth 6\).*press ON once.*Random draws in order/s)
    assert.match(await render(empty), /Random draws 0.*original stack is empty \(0 levels\).*Random draws in order.*None/s)
    assert.match(await render(additional), /Steps already completed · 4.*Only the additional operations below will run.*New steps 2 · New prints 1.*Result levels for the entire request, top first/s)
    assert.match(await render(wakeReview), /If you approve, .*press ON once and verify the main stack and printer tape before running these steps\./)
    assert.match(await render(clear), /Top first 3 · 8.*Keep stack.*Clear stack/s)
  }
  finally { await server.close() }
})
