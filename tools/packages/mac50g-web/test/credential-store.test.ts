import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCredentialStore, type NativeCredentialBridge } from '../src/credential-store.js'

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
