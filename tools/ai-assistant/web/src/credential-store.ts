export interface NativeCredentialBridge {
  read(provider: string): Promise<string | null>
  write(provider: string, value: string): Promise<void>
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
