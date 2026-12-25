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

// 只恢复当前的设置项，旧开关和浏览器旧版内嵌密钥都不能随设置写回。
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
