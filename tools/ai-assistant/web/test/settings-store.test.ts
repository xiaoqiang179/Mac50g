import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restoreSettings } from '../src/settings-store.js'
import { useProviderCredential } from '../src/credential-store.js'

test('preserve the model, URL and screenshot preference when migrating without restoring obsolete flags or keys', async () => {
  const expected = { provider: 'openai' as const, model: 'saved-model', baseURL: 'https://example.invalid', vision: true }
  for (const legacy of [{}, { thinking: false }, { thinking: true }]) {
    const saved = { ...expected, ...legacy, apiKey: 'browser-key' }
    const settings = restoreSettings(saved)
    assert.deepEqual(settings, expected)
    const session = useProviderCredential({
      native: false,
      async read() { return '' },
      async write(provider, key) { assert.deepEqual([provider, key], ['openai', 'browser-key']) },
    })
    await session.selectProvider(settings.provider, saved.apiKey)
    assert.equal(session.apiKey.value, 'browser-key')
  }
})

test('fall back to the server model for missing settings and ignore legacy flags for screenshots', () => {
  assert.deepEqual(restoreSettings(null), { provider: 'deepseek', model: '', baseURL: '', vision: false })
  const saved = { provider: 'claude' as const, thinking: true, vision: false }
  assert.deepEqual(restoreSettings(saved), { provider: 'claude', model: '', baseURL: '', vision: false })
})
