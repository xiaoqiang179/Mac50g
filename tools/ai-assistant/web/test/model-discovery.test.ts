import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate, setTimeout } from 'node:timers/promises'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { feedbackText, language, requestFailure } from '../src/i18n.js'
import { fetchModels } from '../src/stream.js'
import { chatPage } from './chat-page.js'

test('distinguish HTTP, network, timeout and malformed model lists in both languages', async context => {
  const failure = (code: string) => Response.json({ code }, { status: 502 })
  const cases = [
    [Response.json({ code: 'modelsFailed', status: 401, error: 'private' }, { status: 502 }), /HTTP 401/, /HTTP 401/],
    [failure('modelsNetwork'), /connect/, /连接到模型服务/],
    [failure('modelsTimeout'), /timed out/, /超时/],
    [failure('modelsInvalid'), /invalid model list/, /格式有误/],
    [new TypeError('offline'), /connect/, /连接到模型服务/],
    [new Response('invalid'), /invalid model list/, /格式有误/],
    [Response.json({ models: [], unavailable: [{ id: 'test' }] }), /invalid model list/, /格式有误/],
  ] as const
  let index = 0
  context.mock.method(globalThis, 'fetch', async () => {
    const [reply] = cases[index++]
    if (reply instanceof Error) throw reply
    return reply
  })
  for (const [, en, zh] of cases) {
    const error = await fetchModels({ provider: 'openai', apiKey: 'test', language: 'en' })
      .then(() => assert.fail('Expected an error'), err => requestFailure(err, 'modelsFailed'))
    language.value = 'en'
    assert.match(feedbackText(error), en)
    assert.doesNotMatch(feedbackText(error), /private|502/)
    language.value = 'zh-Hans'
    assert.match(feedbackText(error), zh)
  }
})

const unavailable = [
  { id: 'custom<button>', reason: 'unverified' },
  { id: 'embedding', reason: 'unsupported' },
]

test('show supported options, keep a missing selection and distinguish two successful empty states', async context => {
  const { App, language } = await chatPage(context)
  const replies = [{ models: ['gpt-5.4-mini'], unavailable }, { models: [], unavailable }, { models: [] }]
  context.mock.method(globalThis, 'fetch', async (url: string) =>
    url === '/api/health' ? Response.json({ ok: true }) : Response.json(replies.shift()))
  const render = () => renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      state.model.value = 'saved-model'
      return state
    },
  }))
  language.value = 'en'
  const html = await render()
  assert.match(html, /<details[^>]*>.*Other models \(2\).*custom&lt;button&gt;.*Compatibility unverified.*embedding.*Incompatible/s)
  assert.match(html, /saved-model is missing.*saved-model \(not listed\).*<option value="gpt-5\.4-mini"/s)
  assert.doesNotMatch(html, /<option value="(?:custom|embedding)/)
  language.value = 'zh-Hans'
  assert.match(await render(), /没有可供此助手使用的模型.*其他模型（2）.*兼容性未验证.*不兼容/s)
  const empty = await render()
  assert.match(empty, /供应商返回的模型列表为空/)
  assert.doesNotMatch(empty, /其他模型/)
})

test('switch endpoints with credentials, refresh only after editing, and discard a late response', async context => {
  const { App } = await chatPage(context)
  const oldURL = 'https://previous.invalid/v1'
  const reads: string[] = []
  Object.assign(window, {
    mac50gSettings: {
      async read() { return { provider: 'deepseek', baseURL: oldURL, model: 'saved-model' } },
      async write() {},
    },
    mac50gCredentials: {
      async read(provider: string) { reads.push(provider); return 'previous-key' },
      async write() {},
    },
  })
  const requests: unknown[] = []
  let finish: (response: Response) => void
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/conversation') return Response.json({})
    if (url === '/api/health') return Response.json({ ok: true })
    assert.equal(url, '/api/models')
    const { provider, apiKey, baseURL } = JSON.parse(String(init.body))
    requests.push([provider, apiKey, baseURL])
    if (requests.length === 1) return new Promise<Response>(resolve => { finish = resolve })
    return Response.json({ models: ['gpt-5.4-mini', 'gpt-5.4'] })
  })
  await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      state.toggleSettings()
      assert.equal(state.baseURL.value, oldURL)
      assert.deepEqual(reads, [])
      const pending = state.requestModels()
      await setImmediate()
      state.provider.value = 'openai'
      assert.equal(state.apiKey.value, undefined)
      assert.equal(state.baseURL.value, '')
      assert.equal(state.model.value, '')
      state.apiKey.value = 'partial'
      state.baseURL.value = 'https://partial.invalid'
      await setTimeout(450)
      assert.equal(requests.length, 1)
      state.apiKey.value = ' openai-key '
      state.baseURL.value = ''
      state.toggleSettings()
      await setImmediate()
      assert.deepEqual(reads, ['deepseek'])
      assert.deepEqual(requests, [['deepseek', 'previous-key', oldURL], ['openai', 'openai-key', undefined]])
      assert.equal(state.model.value, 'gpt-5.4-mini')
      finish(Response.json({ models: ['late'] }))
      await pending
      assert.deepEqual(state.models.value, ['gpt-5.4-mini', 'gpt-5.4'])
      state.model.value = 'user-selection'
      await state.requestModels()
      assert.equal(state.model.value, 'user-selection')
      state.provider.value = 'deepseek'
      assert.equal(state.model.value, 'saved-model')
      assert.equal(state.baseURL.value, oldURL)
      assert.equal(state.apiKey.value, undefined)
      return state
    },
  }))
})

test('wait for a first model, keep the draft on empty or stale results and allow an explicit selection', async context => {
  const { App } = await chatPage(context)
  Object.assign(window, {
    mac50gSettings: {
      async read() { return { provider: 'openai', model: '', baseURL: '' } },
      async write() {},
    },
    mac50gCredentials: { async read() { return 'keychain-key' }, async write() {} },
  })
  const pending: ((reply: Response) => void)[] = []
  const sent: unknown[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/conversation') return Response.json({})
    if (url === '/api/health') return Response.json({ ok: true })
    if (url === '/api/models') return new Promise<Response>(resolve => pending.push(resolve))
    assert.equal(url, '/api/run')
    const { provider, model, apiKey } = JSON.parse(String(init.body))
    sent.push([provider, model, apiKey])
    return new Response('data: {"type":"done","result":{"answer":"2","keys":[]}}\n\n')
  })
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      const submit = () => state.onSubmit({ text: '1+1', files: [] })
      const first = submit()
      await setImmediate()
      assert.equal(pending.length, 1)
      assert.equal(sent.length, 0)
      pending.shift()!(Response.json({ models: ['gpt-5.4'] }))
      assert.equal(await first, true)
      assert.deepEqual(sent, [['openai', 'gpt-5.4', 'keychain-key']])

      state.provider.value = 'deepseek'
      state.sharing.value = false
      state.apiKey.value = 'test'
      const refresh = state.requestModels()
      const joined = submit()
      await setImmediate()
      assert.equal(pending.length, 1)
      assert.equal(sent.length, 1)
      pending.shift()!(Response.json({ models: [], unavailable }))
      await refresh
      assert.equal(await joined, false)
      assert.equal(await submit(), false)
      assert.equal(pending.length, 0)

      for (const change of ['apiKey', 'baseURL', 'provider'] as const) {
        state.apiKey.value = 'another-key'
        state.sharing.value = false
        const stale = submit()
        await setImmediate()
        state[change].value = { apiKey: 'replacement', baseURL: 'https://example.invalid', provider: 'openai' }[change]
        pending.shift()!(Response.json({ models: ['late'] }))
        assert.equal(await stale, false)
      }
      assert.equal(sent.length, 1)
      // A saved choice waits for its first metadata lookup, then stays usable if listing fails.
      state.apiKey.value = 'updated-key'
      const explicit = submit()
      await setImmediate()
      assert.equal(sent.length, 1)
      pending.shift()!(Response.json({ code: 'modelsTimeout' }, { status: 504 }))
      assert.equal(await explicit, true)
      assert.deepEqual(sent[1], ['openai', 'gpt-5.4', 'updated-key'])
      await setImmediate()
      return state
    },
  }))
  assert.match(html, /model list request timed out/)
})

test('join the first lookup for a restored model, block stale submissions and bypass discovery for a typed or probed ID', async context => {
  const { App } = await chatPage(context)
  Object.assign(window, {
    mac50gSettings: { async read() { return { provider: 'openai', model: 'saved' } }, async write() {} },
    mac50gCredentials: { async read() { return 'test' }, async write() {} },
  })
  const pending: ((reply: Response) => void)[] = []
  const sent: string[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/conversation') return Response.json({})
    if (url === '/api/models') return new Promise<Response>(resolve => pending.push(resolve))
    if (url === '/api/models/probe') return Response.json({ capabilities: { source: 'probe', reasoning: true, tools: true } })
    assert.equal(url, '/api/run')
    sent.push(JSON.parse(String(init.body)).model)
    return new Response('data: {"type":"done","result":{"answer":"Reply","keys":[],"toolCallCount":0}}\n\n')
  })
  await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      await setImmediate()
      const submit = () => state.onSubmit({ text: 'Request', files: [] })
      const stale = submit()
      await setImmediate()
      state.apiKey.value = 'new-key'
      pending.shift()!(Response.json({ models: ['old'] }))
      assert.equal(await stale, false)
      const refresh = state.requestModels()
      await setImmediate()
      const first = submit()
      await setImmediate()
      assert.equal(pending.length, 1)
      assert.equal(sent.length, 0)
      pending.shift()!(Response.json({ models: ['different', 'saved'],
        capabilities: { saved: { source: 'metadata', reasoning: true, tools: true } } }))
      await refresh
      assert.equal(await first, true)
      assert.deepEqual(sent, ['saved'])

      state.apiKey.value = 'changed-key'
      await state.testModel()
      assert.equal(await submit(), true)
      assert.equal(pending.length, 0)
      state.changeModelSettings({ model: 'typed' })
      const slow = state.requestModels()
      await setImmediate()
      assert.equal(await submit(), true)
      pending.shift()!(Response.json({ code: 'modelsFailed', status: 403 }, { status: 500 }))
      await slow
      assert.deepEqual(sent, ['saved', 'saved', 'typed'])
      return state
    },
  }))
})
