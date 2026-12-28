import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { applyActivityEvent, completeMessage, finishRun, projectEvidence, requestHistory } from '../src/activity.js'
import { language } from '../src/i18n.js'
import { sandboxAvailable, streamRun } from '../src/stream.js'
import type { ActivityEntry, ChatMessage, Evidence, RunPayload } from '../src/types.js'

const payload: RunPayload = { language: 'en', intent: 'Draw a graph', provider: 'openai', apiKey: 'test' }
const image = {
  type: 'image', mediaType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
} as const
const sandbox = {
  attempt: 2, receipt: 's2', image, display: { kind: 'graph', text: 'Y(X)' },
  printer: { text: '42\n<button>', bytes: 11 },
}
const evidence = { sandbox, status: 'verified', verified: true, readBack: true } satisfies Evidence

test('offer sandbox mode only when the local health response explicitly supports it', async context => {
  const replies = [
    Response.json({ ok: true, sandbox: true }), Response.json({ ok: true }),
    Response.json({ ok: true, sandbox: 'true' }), Response.json({ ok: false, sandbox: true }),
    Response.json({ ok: true, sandbox: true }, { status: 500 }), new Response('invalid'),
  ]
  const fetch = context.mock.method(globalThis, 'fetch', async () => {
    const reply = replies.shift()
    if (!reply) throw new Error('offline')
    return reply
  })
  assert.equal(await sandboxAvailable(), true)
  for (let i = 0; i < 6; i++) assert.equal(await sandboxAvailable(), false)
  for (const call of fetch.mock.calls)
    assert.deepEqual(call.arguments, ['/api/health', { cache: 'no-store', redirect: 'error' }])
})

async function chatPage(context: TestContext) {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const server = await createServer({
    root, configFile: false, plugins: [vue()], resolve: { alias: { '@': root + 'src' } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  context.after(() => server.close())
  const { default: App } = await server.ssrLoadModule('/src/App.vue')
  const { language } = await server.ssrLoadModule('/src/i18n.ts')
  const writes: string[] = []
  const storage = {
    getItem: (key: string) => key === 'mac50g-web-settings' ? '{"sandboxOnly":true,"approvalMode":"automatic"}' : 'test',
    setItem: (_: string, value: string) => writes.push(value),
  }
  const host = Object.assign(new EventTarget(), { mac50gShowRun: () => assert.fail('Unexpected debugger activation') })
  for (const [key, value] of Object.entries({ localStorage: storage, window: host })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    context.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }

  return { App, language, writes }
}

test('show the chat option only on a capable host and reset it on a new conversation without opening the debugger', async context => {
  const { App, language, writes } = await chatPage(context)
  let supported = true
  const sent: RunPayload[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/health') return Response.json(supported ? { ok: true, sandbox: true } : { ok: true })
    if (url === '/api/models') return Response.json({ models: ['test'] })
    assert.equal(url, '/api/run')
    const payload: RunPayload = JSON.parse(String(init.body))
    sent.push(payload)
    const result = { ...evidence, sandbox: payload.sandboxOnly ? sandbox : undefined, answerDelivered: true,
      answer: 'The screen shows a graph.', keys: [], toolCallCount: 1 }
    const events = [{ type: 'run_started', runId: 'fb066262-4157-4481-b3a2-5af1cd584490' },
      { type: 'answer_delta', text: 'Provisional text before a tool call.' }, { type: 'done', result }]
    return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''))
  })

  function render(mode?: 'sandbox' | 'manual') {
    return renderToString(h({
      ...App,
      async setup(props: unknown, context: unknown) {
        const state = App.setup(props, context)
        // The page intentionally loads health and credentials without blocking the initial render.
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(state.approvalMode.value, 'manual')
        if (mode) {
          state.approvalMode.value = mode
          assert.equal(await state.onSubmit({ text: 'Plot', files: [] }), true)
        }
        return state
      },
    }))
  }
  language.value = 'zh-Hans'
  const html = await render('sandbox')
  assert.match(html, /模型答复.*The screen shows a graph\..*仅沙箱 · 第 2 次尝试.*查看本次运行.*option value="sandbox" selected.*自动执行已关闭/s)
  assert.doesNotMatch(html, /Provisional text/)
  language.value = 'en'
  assert.match(await render('manual'), /Calculator execution verified.*Inspect run.*option value="manual" selected.*Sandbox only/s)
  supported = false
  assert.doesNotMatch(await render(), /Sandbox only/)
  assert.equal(sent[0].sandboxOnly, true)
  assert.equal(Object.hasOwn(sent[1], 'sandboxOnly'), false)
  assert.notEqual(sent[0].conversationId, sent[1].conversationId)
  assert.doesNotMatch(writes.join(''), /sandbox|approval/i)
})

test('offer only the latest result, consume both choices on click and keep manual delivery turns out of model history', async context => {
  const { App, language, writes } = await chatPage(context)
  const ticket = 'de3aabe9-caf2-4b12-b4bc-81fcfa358c01'
  const handoff = { ticket, apply: true, document: true }
  const review = {
    type: 'confirmation', kind: 'sequence', handoff: true, id: 'manual', intent: 'Print',
    operations: ['PUSH 42', 'PR1'], goals: ['42'], generations: [], prints: ['42'], preservedDepth: 0,
  }
  const sent: { url: string; body: Record<string, unknown> }[] = []
  let pending: ReadableStreamDefaultController<Uint8Array>
  const packet = (event: unknown) => new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n')
  const done = (answer: string, result = {}) => packet({ type: 'done', result: {
    answer, keys: [], toolCallCount: 0, verified: false, readBack: false, mismatch: false, ...result,
  } })
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/health') return Response.json({ ok: true, sandbox: true })
    if (url === '/api/models') return Response.json({ models: ['test'] })
    const body = JSON.parse(String(init.body))
    sent.push({ url, body })
    if (url === '/api/run') return new Response(body.intent === 'next' ? done('Next') : done('Plot', { ...evidence, handoff }))
    if (url === '/api/handoff' && body.action === 'document') return new Response(done('Document saved'))
    if (url === '/api/handoff') return new Response(new ReadableStream({
      start(controller) { pending = controller; controller.enqueue(packet(review)) },
    }))
    assert.equal(url, '/api/confirm')
    pending.enqueue(body.approved ? done('Applied locally', { verified: true, readBack: true, keys: ['PR1'] }) : done('Declined'))
    pending.close()
    return new Response(null, { status: 200 })
  })

  async function render(action?: 'apply' | 'document' | 'supersede', approved = true) {
    sent.length = 0
    const html = await renderToString(h({
      ...App,
      async setup(props: unknown, ctx: unknown) {
        const state = App.setup(props, ctx)
        await new Promise(resolve => setImmediate(resolve))
        state.approvalMode.value = action === 'document' ? 'sandbox' : 'automatic'
        await state.onSubmit({ text: 'Plot', files: [] })
        const id = state.messages.value.at(-1).id
        assert.equal(sent.length, 1)
        assert.equal(state.offer.value.ticket, ticket)
        if (action === 'supersede') {
          const next = state.onSubmit({ text: 'next', files: [] })
          assert.equal(state.offer.value, undefined)
          await next
          await state.deliver(id, 'document')
          assert.deepEqual(sent.map(call => call.url), ['/api/run', '/api/run'])
        }
        else if (action) {
          if (!handoff.apply) await state.deliver(id, 'apply')
          const delivery = state.deliver(id, action)
          await state.deliver(id, action)
          await new Promise(resolve => setImmediate(resolve))
          assert.equal(state.offer.value, undefined)
          assert.deepEqual(sent.slice(1), [{ url: '/api/handoff', body: {
            conversationId: state.conversationId, ticket, action, language: language.value, debugLink: true,
          } }])
          if (action === 'apply') {
            assert.deepEqual(state.confirmation.value, review)
            assert.match(state.scope.value, /手动确认/)
            await state.confirmAction(review.id, approved)
            assert.deepEqual(sent.at(-1), { url: '/api/confirm', body: { id: review.id, approved } })
          }
          await delivery
          await state.deliver(id, action)
          assert.equal(state.approvalMode.value, action === 'document' ? 'sandbox' : 'automatic')
          assert.equal(state.messages.value.length, 4)
          const history = requestHistory(state.messages.value, true)
          assert.equal(history.historySelection?.length, 2)
          assert.doesNotMatch(JSON.stringify(history), /Applied locally|Document saved|Declined/)
        }
        assert.equal(JSON.stringify(state.messages.value).includes(ticket), false)
        return state
      },
    }))
    assert.equal((html + writes.join('')).includes(ticket), false)
    return html
  }
  language.value = 'zh-Hans'
  assert.match(await render(), /审核并应用到前台.*另存并打开独立文档/s)
  assert.doesNotMatch(await render('supersede'), /审核并应用到前台|另存并打开独立文档/)
  assert.match(await render('apply'), /审核并应用到前台.*Applied locally/s)
  assert.match(await render('apply', false), /审核并应用到前台.*Declined/s)
  language.value = 'en'
  handoff.apply = false
  const limited = await render()
  assert.match(limited, /could not be verified.*Save and open a separate document/s)
  assert.doesNotMatch(limited, /Review and apply/)
  assert.match(await render('document'), /Save and open a separate document.*Document saved/s)
})

test('send only the chat restriction and block both forms of foreground approval, even with a stale auto-run choice', async context => {
  const sent: unknown[] = []
  const sequence = { type: 'confirmation', kind: 'sequence', id: 's', intent: 'Square', operations: ['SQ'], goals: ['SQ'], prints: [] }
  const clear = { type: 'confirmation', id: 'c', depth: 1, preview: ['9'], expiresAt: Date.now() + 5000 }
  let proposal: unknown = sequence
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sent.push([url, JSON.parse(String(init.body))])
    return new Response(proposal ? 'data: ' + JSON.stringify(proposal) + '\n\n' : '')
  })
  const signal = new AbortController().signal
  const show = () => assert.fail('Unexpected foreground approval card')
  const forced = { ...payload, sandboxOnly: true as const }
  await assert.rejects(streamRun(payload, show, undefined, { mode: 'sandbox', signal }), { code: 'sandboxBlocked' })
  await assert.rejects(streamRun(forced, show, undefined, { mode: 'automatic', signal }), { code: 'sandboxBlocked' })
  proposal = clear
  await assert.rejects(streamRun(payload, show, undefined, { mode: 'sandbox', signal }), { code: 'sandboxBlocked' })
  proposal = undefined
  await assert.rejects(streamRun(payload, show), { code: 'noStream' })
  await assert.rejects(streamRun(payload, show, undefined, { mode: 'automatic', signal }), { code: 'noStream' })
  assert.deepEqual(sent, [forced, forced, forced, payload, payload].map(body => ['/api/run', body]))
})

test('keep the latest sandbox evidence and the native run link without resending frames or paper as history', async context => {
  const runId = 'f33f10cb-9831-482b-8882-763d903ea4bf'
  const result = { ...evidence, answer: 'Here is the plot.', keys: [], toolCallCount: 4 }
  const events = [
    { type: 'run_started', runId },
    { type: 'evidence', ...evidence, sandbox: { attempt: 1, printer: { text: 'old', bytes: 3 } } },
    { type: 'evidence', ...evidence }, { type: 'done', result },
  ]
  context.mock.method(globalThis, 'fetch', async () =>
    new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('')))
  const message: ChatMessage = { id: 'a', role: 'assistant', text: '', activity: [] }
  await streamRun({ ...payload, debugLink: true }, event => {
    if (event.type === 'run_started') message.runId = event.runId
    if (event.type === 'evidence') message.evidence = projectEvidence(event)
    if (event.type === 'done') {
      assert.deepEqual(message.evidence?.sandbox, sandbox)
      completeMessage(message, event.result)
    }
  })
  assert.equal(message.runId, runId)
  assert.deepEqual(message.evidence?.sandbox, sandbox)
  const next = requestHistory([message], true)
  assert.deepEqual(next.history, [{ role: 'assistant', content: result.answer }])
  assert.doesNotMatch(JSON.stringify(next), /Y\(X\)|42|button|iVBOR|s2|old/)
})

test('summarize sandbox progress in either language without revealing source text, private attachments or internal errors', () => {
  const entries: ActivityEntry[] = []
  const tools = ['start_sandbox', 'read_sandbox', 'sandbox_keys', 'sandbox_program',
    'sandbox_checkpoint', 'search_manual', 'finish_sandbox']
  for (const name of tools) {
    const call = { id: name, name, args: { program: 'private' } }
    applyActivityEvent(entries, { type: 'tool_start', ...call })
    const result = {
      role: 'sandbox', status: 'ok', attempt: 2, display: { kind: 'graph', text: 'private' },
      outcome: 'completed', confirmed: [['leftShift', 'soft3'], ['soft6']],
      references: [{ id: 'G147', startPage: 178, endPage: 179, pdf: 'private' }], image,
    }
    applyActivityEvent(entries, { type: 'tool_result', ...call, result })
    const entry = entries.at(-1)
    assert.ok(entry?.type === 'tool')
    const { tool } = entry
    assert.equal(tool.status, 'done')
    language.value = 'zh-Hans'
    assert.notEqual(tool.title, name)
    assert.match(tool.detail, /第 2 次尝试.*操作完成.*leftShift \+ soft3 · soft6.*图形.*G147 · PDF 第 178–179 页/s)
    language.value = 'en'
    assert.notEqual(tool.title, name)
    assert.match(tool.detail, /Attempt 2.*Completed.*Graph.*G147 · PDF pages 178–179/s)
  }
  const call = { id: 'a', name: 'sandbox_keys', args: {} }
  for (const [result, status] of [[{ role: 'foreground', status: 'ok' }, 'unknown'],
    [{ role: 'sandbox', status: 'partial', attempt: 2 }, 'partial'], [undefined, 'error']] as const) {
    applyActivityEvent(entries, { type: 'tool_start', ...call })
    applyActivityEvent(entries, { type: 'tool_result', ...call, result, error: result ? undefined : 'private' })
    const entry = entries.at(-1)
    assert.ok(entry?.type === 'tool' && entry.tool.status === status)
  }
  applyActivityEvent(entries, { type: 'tool_start', ...call })
  finishRun(entries)
  const entry = entries.at(-1)
  assert.ok(entry?.type === 'tool' && entry.tool.status === 'unknown')
  assert.doesNotMatch(JSON.stringify(entries), /private|iVBOR/)
})

test('render a passive bilingual LCD and virtual tape with a text fallback, separate from foreground verification', async () => {
  const server = await createServer({
    root: fileURLToPath(new URL('../../../', import.meta.url)), configFile: false, plugins: [vue()],
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  try {
    const { default: Panel } = await server.ssrLoadModule('/src/components/EvidencePanel.vue')
    const { language } = await server.ssrLoadModule('/src/i18n.ts')
    const render = (data: Evidence) => renderToString(h(Panel, { evidence: projectEvidence(data) }))
    language.value = 'en'
    const html = await render(evidence)
    assert.match(html, /Sandbox only · Attempt 2.*No input was sent to your calculator.*Sandbox execution verified/s)
    assert.ok(html.includes('src="data:image/png;base64,' + image.data + '"'))
    assert.match(html, /Virtual tape · 11 bytes.*42\n&lt;button&gt;/s)
    assert.doesNotMatch(html, /<button|<a |Calculator execution verified/)
    language.value = 'zh-Hans'
    assert.match(await render(evidence), /仅沙箱 · 第 2 次尝试.*未向前台计算器发送.*沙箱操作已核验.*虚拟纸带/s)
    const program = await render({ ...evidence, answerDelivered: true, sandbox: {
      ...sandbox, evaluation: { depth: 0, body: '7 6 * <button>' }, restores: 1, restarts: 0, newPrinterBytes: 4,
    } })
    assert.match(program, /恢复 1 次 · 重启 0 次.*EVAL · 程序下方的对象数 · 0.*7 6 \* &lt;button&gt;.*本次新增 · 4 字节/s)
    assert.doesNotMatch(program, /<button|<a /)
    assert.match(await render({ ...evidence, sandbox: {
      ...sandbox, display: { kind: 'algebraic', text: '23' }, algebraicValue: '23',
    } }), /ALG 屏幕读数 · 23/)
    assert.doesNotMatch(await render({ ...evidence, sandbox: {
      ...sandbox, algebraicValue: '23', evaluation: { depth: -1, body: 'private' }, newPrinterBytes: -1,
    } }), /ALG 屏幕读数|private|本次新增/)
    const malformed = { ...sandbox, image: { ...image, data: 'https://invalid.invalid/private' } }
    const fallback = await render({ ...evidence, sandbox: malformed })
    assert.match(fallback, /屏幕：Y\(X\)/)
    assert.doesNotMatch(fallback, /<img|private/)
    assert.doesNotMatch(await render({ ...evidence, sandbox: { attempt: -1 } }), /已核验/)
  }
  finally { await server.close() }
})
