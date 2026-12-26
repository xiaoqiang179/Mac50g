// Keep Chinese as the fallback for legacy clients that omit the language.
export type Language = 'en' | 'zh-Hans';

export function answerLanguage(language?: Language): string {
  return language === 'en'
    ? 'Answer in English unless the user explicitly requests another language.'
    : '默认使用简体中文回答，用户明确指定其他回答语言时按用户要求。';
}

const statusText = {
  thinking: ['正在思考…', 'Thinking…'],
  manual: ['正在查阅 HP 50g 手册…', 'Searching the HP 50g manual…'],
} as const;

export function status(code: keyof typeof statusText, language?: Language) {
  return { type: 'status', code, message: statusText[code][language === 'en' ? 1 : 0] } as const;
}
