import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { loadDocumentChat } from '../src/document-chat.js'
import { clientHeaders, fetchModels, probeModel, sendConfirmation, streamRun } from '../src/stream.js'

const token = '43968d7f-fc42-4cd8-8749-8a33f53b76c0'
function fakeWindow(context: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const host = { top: {} as object, location: new URL('http://127.0.0.1:40891/'), mac50gWindowToken: token }
  host.top = host
  Object.defineProperty(globalThis, 'window', { configurable: true, value: host })
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  return host
}

test('attach fresh window authentication only in the loopback main frame', context => {
  const host = fakeWindow(context)
  const header = () => clientHeaders()['X-Mac50g-Window']
  assert.equal(header(), token)
  host.top = {}
  assert.equal(header(), undefined)
  host.top = host
  for (const origin of ['about:blank', 'http://example.invalid', 'https://127.0.0.1:40891']) {
    host.location = new URL(origin)
    assert.equal(header(), undefined)
  }
  host.location = new URL('http://127.0.0.1:40891/')
  host.mac50gWindowToken = 'invalid'
  assert.equal(header(), undefined)
  host.mac50gWindowToken = '7ecc7cc3-5a6c-4c1c-8b1a-422dc937c1b1'
  assert.equal(header(), host.mac50gWindowToken)
})

test('send window authentication as a header only and reject cross-origin redirects on every assistant endpoint', async context => {
  fakeWindow(context)
  const seen: string[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    seen.push(url)
    assert.equal(new Headers(init.headers).get('X-Mac50g-Window'), token)
    assert.equal(new Headers(init.headers).get('X-Mac50g-Client'), 'assistant')
    assert.equal(init.redirect, 'error')
    assert.ok(!url.includes(token) && !String(init.body).includes(token))
    if (url === '/api/run') return new Response('data: {"type":"cancelled"}\n\n')
    return Response.json({ models: [], ...(url.endsWith('/probe') && { capabilities: { source: 'probe' } }) })
  })
  const credentials = { provider: 'deepseek', apiKey: 'test', language: 'en' } as const
  await loadDocumentChat()
  await fetchModels(credentials)
  await probeModel({ ...credentials, model: 'test', approved: true })
  await streamRun({ ...credentials, intent: 'Example' }, () => {})
  await sendConfirmation('example', false)
  assert.deepEqual(seen, ['/api/conversation', '/api/models', '/api/models/probe', '/api/run', '/api/confirm'])
})
