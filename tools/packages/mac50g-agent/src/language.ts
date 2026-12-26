import { en } from './locales/en.js';
import { zhHans } from './locales/zh-Hans.js';

// Keep Chinese as the fallback for legacy clients that omit the language.
export type Language = 'en' | 'zh-Hans';

export function requestLanguage(value: unknown): Language {
  return value === 'en' ? 'en' : 'zh-Hans';
}

export function answerLanguage(language?: Language): string {
  return language === 'en'
    ? 'Answer in English unless the user explicitly requests another language.'
    : '默认使用简体中文回答，用户明确指定其他回答语言时按用户要求。';
}

export function localText(language?: Language) {
  return language === 'en' ? en : zhHans;
}

export type LocalizedText = Record<Language, string>;

// Render only host-owned notices in both languages. Never translate a
// user request, model reply, or device reading by matching its wording.
export function bothLanguages(render: (text: typeof en, language: Language) => string): LocalizedText {
  return { en: render(en, 'en'), 'zh-Hans': render(zhHans, 'zh-Hans') };
}

export function selectedText(text: LocalizedText, language?: Language): string {
  return text[requestLanguage(language)];
}

export function status(code: 'thinking' | 'manual', language?: Language) {
  return { type: 'status', code, message: localText(language)[code] } as const;
}
