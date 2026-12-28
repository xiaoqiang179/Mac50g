import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { applyActivityEvent, completeMessage, finishRun, projectEvidence, requestHistory } from '../src/activity.js'
import { chatPage } from './chat-page.js'
import { language } from '../src/i18n.js'
import { streamRun } from '../src/stream.js'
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

test('keep sandbox exploration separate from delivery and reject stale handoff controls', async context => {
  const { App, language, writes } = await chatPage(context)
  const sent: RunPayload[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/models') return Response.json({ models: ['test'] })
    assert.equal(url, '/api/run')
    sent.push(JSON.parse(String(init.body)))
    const result = { ...evidence, answerDelivered: true, answer: 'Private answer', keys: [], toolCallCount: 1,
      handoff: { ticket: 'old-ticket', apply: true, document: true } }
    return new Response('data: ' + JSON.stringify({ type: 'done', result }) + '\n\n')
  })
  const render = () => renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(state.approvalMode.value, 'manual')
      assert.equal(await state.onSubmit({ text: 'Plot', files: [] }), true)
      return state
    },
  }))
  language.value = 'zh-Hans'
  const html = await render()
  assert.match(html, /沙箱仅用于探索，尚未在前台完成任务/)
  assert.doesNotMatch(html, /Private answer|old-ticket|iVBOR|仅沙箱|另存|应用到前台|沙箱操作已核验/)
  language.value = 'en'
  assert.match(await render(), /has not completed the task on your calculator/)
  assert.equal(Object.hasOwn(sent[0], 'sandboxOnly'), false)
  assert.notEqual(sent[0].conversationId, sent[1].conversationId)
  assert.doesNotMatch(writes.join(''), /sandbox|approval/i)
})

test('retain the native run link without treating private evidence as a foreground observation or history', async context => {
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
      assert.deepEqual(message.evidence, { status: 'insufficient', verified: false })
      completeMessage(message, event.result)
    }
  })
  assert.equal(message.runId, runId)
  assert.deepEqual(message.evidence, { status: 'insufficient', verified: false })
  const next = requestHistory([message], true)
  assert.deepEqual(next.history, [])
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
