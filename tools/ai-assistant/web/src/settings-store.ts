import type { ProviderName } from './types.js'

export const PROVIDERS: { value: ProviderName; label: string; placeholder: string }[] = [
  { value: 'deepseek', label: 'DeepSeek', placeholder: 'https://api.deepseek.com' },
  { value: 'openai', label: 'OpenAI', placeholder: '' },
  { value: 'claude', label: 'Claude', placeholder: '' },
]

export interface AssistantSettings {
  provider: ProviderName
  model: string
  baseURL: string
  vision: boolean
}

// Restore only current settings. Never write obsolete flags or legacy inline browser keys back to storage.
export function restoreSettings(saved?: Partial<AssistantSettings> | null): AssistantSettings {
  return {
    provider: PROVIDERS.find(p => p.value === saved?.provider)?.value ?? 'deepseek',
    model: typeof saved?.model === 'string' ? saved.model : '',
    baseURL: typeof saved?.baseURL === 'string' ? saved.baseURL : '',
    vision: saved?.vision === true,
  }
}

interface NativeSettingsBridge {
  read(): Promise<Partial<AssistantSettings> | null>
  write(value: AssistantSettings): Promise<void>
}

declare global {
  interface Window {
    mac50gSettings?: NativeSettingsBridge
  }
}

export function nativeSettingsBridge(): NativeSettingsBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.mac50gSettings
}
