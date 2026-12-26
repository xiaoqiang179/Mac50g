import { en } from './locales/en.js';
import { zhHans } from './locales/zh-Hans.js';

// Keep Chinese as the fallback for legacy clients that omit the language.
export type Language = 'en' | 'zh-Hans';

export function answerLanguage(language?: Language): string {
  return language === 'en'
    ? 'Answer in English unless the user explicitly requests another language.'
    : '默认使用简体中文回答，用户明确指定其他回答语言时按用户要求。';
}

export function localText(language?: Language) {
  return language === 'en' ? en : zhHans;
}

export function status(code: 'thinking' | 'manual', language?: Language) {
  return { type: 'status', code, message: localText(language)[code] } as const;
}
