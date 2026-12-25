import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restoreSettings } from '../src/settings-store.js'
import { useProviderCredential } from '../src/credential-store.js'

test('恢复旧设置时保留原模型、地址和截图偏好，不写回旧开关或密钥', async () => {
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

test('缺项使用服务端默认模型，截图偏好不受旧开关影响', () => {
  assert.deepEqual(restoreSettings(null), { provider: 'deepseek', model: '', baseURL: '', vision: false })
  const saved = { provider: 'claude' as const, thinking: true, vision: false }
  assert.deepEqual(restoreSettings(saved), { provider: 'claude', model: '', baseURL: '', vision: false })
})
