import { ref } from 'vue'

export interface NativeCredentialBridge {
  read(provider: string): Promise<string | null>
  write(provider: string, value: string): Promise<void>
}

export function useProviderCredential(store: CredentialStore) {
  // undefined means Keychain has not been queried. An empty string means the key is absent or was cleared.
  const apiKey = ref<string>()
  const loadingCredential = ref(false)
  const credentialError = ref<'' | 'keyMissing' | 'keyRead' | 'keyWrite'>('')
  let provider = ''
  let generation = 0

  async function readCredential() {
    if (apiKey.value !== undefined || loadingCredential.value) return
    const current = generation
    loadingCredential.value = true
    credentialError.value = ''
    try {
      const key = await store.read(provider)
      if (current === generation) apiKey.value = key
    }
    catch {
      if (current === generation)
        credentialError.value = 'keyRead'
    }
    finally {
      if (current === generation) loadingCredential.value = false
    }
  }

  async function saveCredential() {
    if (apiKey.value === undefined) return
    const current = generation
    credentialError.value = ''
    try {
      await store.write(provider, apiKey.value.trim())
    }
    catch {
      if (current === generation)
        credentialError.value = 'keyWrite'
    }
  }

  async function selectProvider(name: string, legacyKey?: string) {
    provider = name
    generation++
    loadingCredential.value = false
    credentialError.value = ''
    apiKey.value = undefined
    if (store.native) return
    await readCredential()
    if (apiKey.value === '' && legacyKey) {
      apiKey.value = legacyKey
      await saveCredential()
    }
  }

  return { apiKey, loadingCredential, credentialError, selectProvider, readCredential, saveCredential }
}

export interface CredentialStore {
  native: boolean
  read(provider: string): Promise<string>
  write(provider: string, value: string): Promise<void>
}

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

declare global {
  interface Window {
    mac50gCredentials?: NativeCredentialBridge
  }
}

export function createCredentialStore(
  bridge: NativeCredentialBridge | undefined = typeof window === 'undefined'
    ? undefined
    : window.mac50gCredentials,
  storage: StorageLike = localStorage,
): CredentialStore {
  if (bridge) {
    return {
      native: true,
      async read(provider) { return (await bridge.read(provider)) ?? '' },
      async write(provider, value) { await bridge.write(provider, value) },
    }
  }
  const key = (provider: string) => `mac50g-web-api-key-${provider}`
  return {
    native: false,
    async read(provider) { return storage.getItem(key(provider)) ?? '' },
    async write(provider, value) {
      if (value) storage.setItem(key(provider), value)
      else storage.removeItem(key(provider))
    },
  }
}
