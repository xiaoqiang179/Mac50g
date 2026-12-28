import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chatPage } from './chat-page.js'
import { destination, loadDocumentChat } from '../src/document-chat.js'
import type { RunPayload } from '../src/types.js'

const conversationId = 'f33f10cb-9831-482b-8882-763d903ea4bf'
const history = [
  { role: 'user', content: 'Earlier request', approved: true, apiKey: 'never-restore' },
  { role: 'assistant', content: 'a'.repeat(4050) + ' corrected suffix', reasoning: 'never-restore' },
  { role: 'tool', content: 'never-restore' }, { role: 'system', content: 'never-restore' },
]
const saved = { conversationId, history, provider: 'openai', baseURL: 'https://example.invalid/v1' }
const answer = () => new Response('data: ' + JSON.stringify({
  type: 'done', result: { answer: 'Reply', status: 'answered', verified: false, keys: [], toolCallCount: 0 },
}) + '\n\n')

test('load only document text from a same-origin request without caching, credentials in addresses or inherited controls', async context => {
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/conversation')
    assert.equal(init.method, 'GET')
    assert.equal(new Headers(init.headers).get('X-Mac50g-Client'), 'assistant')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.redirect, 'error')
    return Response.json({ ...saved, approvalMode: 'automatic', budget: { maxCalls: 1 }, ticket: 'never-restore' })
  })
  const result = await loadDocumentChat()
  assert.equal(result?.conversationId, conversationId)
  assert.equal(result?.previous, destination('openai', 'https://test:secret@example.invalid/v1/?s=1#test'))
  assert.equal(result?.messages.length, 2)
  assert.ok(result.messages[1].text.endsWith(' corrected suffix'))
  assert.doesNotMatch(JSON.stringify(result), /never-restore|automatic|maxCalls|secret/)
})

test('support a previous sidecar and an unsaved document without inventing persisted history', async context => {
  const replies = [new Response(null, { status: 404 }), new Response('html', { headers: { 'content-type': 'text/html' } }),
    Response.json({}), new Response(null, { status: 403 })]
  context.mock.method(globalThis, 'fetch', async () => replies.shift()!)
  for (let i = 0; i < 3; i++) assert.equal(await loadDocumentChat(), undefined)
  await assert.rejects(loadDocumentChat())
})

test('restore one native document, require an explicit decision when changing providers and never repost the transcript', async context => {
  const { App, writes } = await chatPage(context)
  const reads: string[] = []
  Object.assign(window, {
    mac50gSettings: { async read() { return { provider: 'deepseek', model: 'test' } }, async write() {} },
    mac50gCredentials: { async read(provider: string) { reads.push(provider); return 'test' }, async write() {} },
  })
  const sent: RunPayload[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/conversation') return Response.json(saved)
    if (url === '/api/models') return Response.json({ models: ['test'] })
    assert.equal(url, '/api/run')
    sent.push(JSON.parse(String(init.body)))
    return answer()
  })
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      const submit = () => state.onSubmit({ text: 'New request', files: [] })
      assert.equal(state.approvalMode.value, 'manual')
      assert.equal(state.messages.value.length, 2)
      assert.equal(await submit(), false)
      assert.deepEqual(reads, [])
      state.sharing.value = false
      assert.equal(await submit(), true)
      state.baseURL.value = 'https://other.invalid'
      assert.equal(await submit(), false)
      state.sharing.value = true
      assert.equal(await submit(), true)
      state.baseURL.value = ''
      return state
    },
  }))
  assert.deepEqual(sent.map(body => body.shareHistory), [false, true])
  for (const body of sent) {
    assert.equal(body.conversationId, conversationId)
    assert.equal(body.history, undefined)
    assert.equal(body.historySelection, undefined)
  }
  assert.match(html, /Earlier request.*corrected suffix.*Share earlier messages.*Send only new messages.*Include recent conversation/s)
  assert.doesNotMatch(html + JSON.stringify(writes), /never-restore/)
})

test('keep standalone chats in memory and continue to exclude earlier messages after declining sharing', async context => {
  const { App, writes } = await chatPage(context)
  const sent: RunPayload[] = []
  const urls: string[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    urls.push(url)
    if (url === '/api/models') return Response.json({ models: ['test'] })
    assert.equal(url, '/api/run')
    sent.push(JSON.parse(String(init.body)))
    return answer()
  })
  await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      const submit = (text: string) => state.onSubmit({ text, files: [] })
      assert.equal(await submit('Earlier request'), true)
      state.baseURL.value = 'https://new.invalid/v1'
      assert.equal(await submit('Blocked'), false)
      state.sharing.value = false
      assert.equal(await submit('New request'), true)
      assert.equal(await submit('Follow-up'), true)
      return state
    },
  }))
  assert.ok(!urls.includes('/api/conversation'))
  assert.notEqual(sent[0].conversationId, sent[1].conversationId)
  assert.equal(sent[1].conversationId, sent[2].conversationId)
  assert.deepEqual(sent[1].history, [])
  assert.deepEqual(sent[2].history?.map(turn => turn.content), ['New request', 'Reply'])
  assert.doesNotMatch(JSON.stringify(writes), /Earlier request|New request|Follow-up/)
})

test('return a rejected history choice to the draft without changing the destination, model or sharing decision', async context => {
  const { App } = await chatPage(context)
  Object.assign(window, {
    mac50gSettings: { async read() { return { provider: 'deepseek', model: 'saved' } }, async write() {} },
    mac50gCredentials: { async read() { return 'test' }, async write() {} },
  })
  const sent: RunPayload[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/conversation') return Response.json(saved)
    if (url === '/api/models') return Response.json({ models: ['other'] })
    assert.equal(url, '/api/run')
    sent.push(JSON.parse(String(init.body)))
    return Response.json({ code: 'historyChoice', error: 'host detail' }, { status: 409 })
  })
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      state.sharing.value = false
      const submit = () => state.onSubmit({ text: 'Keep this draft', files: [] })
      assert.equal(await submit(), false)
      assert.equal(state.messages.value.length, 2)
      assert.equal(state.model.value, 'saved')
      assert.equal(state.sharing.value, false)
      assert.equal(state.changedService.value, true)
      assert.equal(state.historyConflict.value, true)
      assert.equal(await submit(), false)
      return state
    },
  }))
  assert.deepEqual(sent.map(row => row.shareHistory), [false, false])
  assert.ok(sent.every(row => !row.history && row.model === 'saved' && row.conversationId === conversationId))
  assert.match(html, /The request was not sent/)
  assert.doesNotMatch(html, /Keep this draft|host detail/)
})
