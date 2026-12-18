import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCredentialStore, useProviderCredential, type NativeCredentialBridge } from '../src/credential-store.js'

test('打开助手和切换供应商不访问钥匙串，首次使用才读取，读取不触发写回', async () => {
  const calls: string[] = []
  const session = useProviderCredential({
    native: true,
    async read(provider) { calls.push(provider); return 'saved' },
    async write(provider, key) { calls.push(`${provider}=${key}`) },
  })
  await session.selectProvider('deepseek', 'legacy')
  await session.selectProvider('openai')
  assert.deepEqual(calls, [])
  assert.equal(session.apiKey.value, undefined)
  await session.readCredential()
  await session.readCredential()
  assert.equal(session.apiKey.value, 'saved')
  assert.deepEqual(calls, ['openai'])
  await session.selectProvider('claude')
  assert.equal(session.apiKey.value, undefined)
  session.apiKey.value = 'manual'
  await session.saveCredential()
  await session.readCredential()
  session.apiKey.value = ''
  await session.saveCredential()
  await session.readCredential()
  assert.deepEqual(calls, ['openai', 'claude=manual', 'claude='])
})

test('取消钥匙串授权后可以重试，切换供应商后丢弃迟到的读取结果', async () => {
  let calls = 0
  const session = useProviderCredential({
    native: true,
    async read() {
      if (++calls === 1) throw new Error('cancelled')
      return 'saved'
    },
    async write() { assert.fail('unexpected write') },
  })
  await session.selectProvider('deepseek')
  await session.readCredential()
  assert.ok(session.credentialError.value)
  assert.equal(session.loadingCredential.value, false)
  assert.equal(session.apiKey.value, undefined)
  await session.readCredential()
  assert.equal(session.apiKey.value, 'saved')
  assert.equal(session.credentialError.value, '')
  await session.selectProvider('openai')
  const pending = session.readCredential()
  await session.selectProvider('claude')
  await pending
  assert.equal(session.apiKey.value, undefined)
})

test('浏览器保留旧配置迁移，按供应商恢复已有密钥', async () => {
  const session = useProviderCredential({
    native: false,
    async read(provider) { return provider === 'deepseek' ? 'stored' : '' },
    async write(provider, key) { assert.deepEqual([provider, key], ['openai', 'legacy']) },
  })
  await session.selectProvider('openai', 'legacy')
  assert.equal(session.apiKey.value, 'legacy')
  await session.selectProvider('deepseek', 'legacy')
  assert.equal(session.apiKey.value, 'stored')
})

test('native credential bridge takes priority over browser storage', async () => {
  const writes: Array<[string, string]> = []
  const bridge: NativeCredentialBridge = {
    async read(provider) { return provider === 'openai' ? 'native-key' : null },
    async write(provider, value) { writes.push([provider, value]) },
  }
  const storage = {
    getItem: () => 'browser-key',
    setItem: () => assert.fail('must not persist native key in localStorage'),
    removeItem: () => assert.fail('must not touch localStorage'),
  }
  const store = createCredentialStore(bridge, storage)
  assert.equal(store.native, true)
  assert.equal(await store.read('openai'), 'native-key')
  await store.write('openai', 'changed')
  assert.deepEqual(writes, [['openai', 'changed']])
})

test('browser credential store keeps provider keys separate', async () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  const store = createCredentialStore(undefined, storage)
  await store.write('openai', 'openai-key')
  await store.write('claude', 'claude-key')
  assert.equal(await store.read('openai'), 'openai-key')
  assert.equal(await store.read('claude'), 'claude-key')
  await store.write('openai', '')
  assert.equal(await store.read('openai'), '')
})
