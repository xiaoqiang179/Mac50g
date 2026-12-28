import { ref } from 'vue'
import { en } from './locales/en.js'
import { zhHans } from './locales/zh-Hans.js'

export type Language = 'en' | 'zh-Hans'

declare global {
  interface Window {
    mac50gLanguage?: Language
  }
}

// The host selects a language before scripts run. Standalone browsers use the first supported preference.
export function resolveLanguage(native: unknown, preferred: readonly string[]): Language {
  if (native === 'en' || native === 'zh-Hans') return native
  for (const tag of preferred) {
    try {
      const locale = new Intl.Locale(tag)
      if (locale.language === 'en') return 'en'
      if (locale.language === 'zh' && locale.maximize().script === 'Hans') return 'zh-Hans'
    }
    catch {
      // Ignore unrecognized language tags.
    }
  }
  return 'en'
}

export const language = ref<Language>('en')

export function installLanguage(host: Window): void {
  function update() {
    language.value = resolveLanguage(host.mac50gLanguage, host.navigator.languages)
    host.document.documentElement.lang = language.value
    host.document.title = t('title')
  }
  update()
  host.addEventListener('mac50g-language', update)
  host.addEventListener('languagechange', update)
}

export const translations = { en, 'zh-Hans': zhHans } satisfies Record<Language, typeof en>
export type TextKey = keyof typeof en

export function hasTranslation(key: string): key is TextKey {
  return Object.hasOwn(en, key)
}

// Insert raw keys, screen text, and quoted user input only after choosing the template.
export function t(key: TextKey, ...args: unknown[]): string {
  const text = translations[language.value][key]
  return text.replace(/\{(\d+)\}/g, (_, index) => String(args[index]))
}

// Selecting a suggestion sends it immediately. Suggestions cover calculations. Manual lookups can still appear during execution.
export function calculationSuggestions(): string[] {
  return [t('calculate', '12 × 34'), t('calculate', 'sin(π/2)'), t('calculate', '√169'), t('powerExample')]
}

export interface Feedback {
  code?: string
  message: string
  keys?: string[]
  httpStatus?: number
}

const feedbackKeys = new Set<string>([
  'connecting', 'reading', 'thinking', 'verifying', 'manual', 'cancelled', 'timeout', 'iterations',
  'invalidJSON', 'invalidConfirmation', 'missingFields', 'unknownProvider', 'busy', 'runFailed', 'modelsFailed', 'noStream',
  'modelsNetwork', 'modelsTimeout', 'modelsInvalid', 'modelUnverified', 'modelUnsupported',
  'takenOver', 'takingOver', 'stopping', 'foregroundMissing',
  'unsupported_reasoning_model', 'unsupported_vision_model', 'model_truncated', 'model_request_failed',
] satisfies TextKey[])

export function feedbackText(event?: Feedback): string {
  if (!event) return ''
  if (event.code === 'modelsFailed' && event.httpStatus) return t('modelsHTTP', event.httpStatus)
  const summary = event.code && feedbackKeys.has(event.code) ? t(event.code as TextKey) : event.message
  if (!event.keys) return summary
  return [summary, t('keys', event.keys.join(' ') || t('noKeys'))].join('\n')
}

export function requestFailure(error: unknown, fallback: 'runFailed' | 'modelsFailed'): Feedback {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  const status = error instanceof Error && 'httpStatus' in error ? error.httpStatus : undefined
  return {
    code: typeof code === 'string' && feedbackKeys.has(code) ? code : fallback,
    message: error instanceof Error ? error.message : String(error),
    ...(typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599 && { httpStatus: status }),
  }
}
