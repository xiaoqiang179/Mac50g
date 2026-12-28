import type { InferenceOptions, ProviderName, TaskBudget } from './types.js'

export const PROVIDERS: { value: ProviderName; label: string; placeholder: string }[] = [
  { value: 'deepseek', label: 'DeepSeek', placeholder: 'https://api.deepseek.com' },
  { value: 'openai', label: 'OpenAI', placeholder: '' },
  { value: 'claude', label: 'Claude', placeholder: '' },
]

export interface AssistantSettings extends InferenceOptions {
  budget?: TaskBudget
  provider: ProviderName
  model: string
  baseURL: string
  vision: boolean
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0

// Use a closed set of fields even when the browser restores a stale settings object.
export function inferenceOptions(saved?: Partial<AssistantSettings> | null): InferenceOptions {
  const { protocol, reasoningEffort, stream, maxOutputTokens } = saved ?? {}
  return {
    ...((protocol === 'responses' || protocol === 'chat' || protocol === 'messages') && { protocol }),
    ...((reasoningEffort === 'low' || reasoningEffort === 'medium' || reasoningEffort === 'high') && { reasoningEffort }),
    ...(typeof stream === 'boolean' && { stream }),
    ...(positive(maxOutputTokens) && { maxOutputTokens }),
    vision: saved?.vision === true,
  }
}

// Restore only current settings. Never write obsolete flags or legacy inline browser keys back to storage.
export function restoreSettings(saved?: Partial<AssistantSettings> | null): AssistantSettings {
  const budget: TaskBudget = {}
  for (const key of ['maxCalls', 'maxTokens', 'timeoutMs'] as const) {
    const limit = saved?.budget?.[key]
    if (positive(limit)) budget[key] = limit
  }
  return {
    ...inferenceOptions(saved),
    ...(Object.keys(budget).length && { budget }),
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
