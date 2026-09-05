export interface AssistantSettings {
  provider?: 'deepseek' | 'openai' | 'claude'
  model?: string
  baseURL?: string
  thinking?: boolean
  vision?: boolean
  apiKey?: string
}

interface NativeSettingsBridge {
  read(): Promise<AssistantSettings | null>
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
