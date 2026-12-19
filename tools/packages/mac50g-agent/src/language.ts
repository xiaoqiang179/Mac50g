// 请求级语言。旧客户端和 CLI 不传语言时保留原来的中文默认值。
export type Language = 'en' | 'zh-Hans';

export function answerLanguage(language?: Language): string {
  return language === 'en'
    ? 'Answer in English unless the user explicitly requests another language.'
    : '默认使用简体中文回答，用户明确指定其他回答语言时按用户要求。';
}

const statusText = {
  connecting: ['正在连接计算器控制接口…', 'Connecting to the calculator…'],
  reading: ['正在读取计算器状态…', 'Reading calculator status…'],
  thinking: ['正在思考…', 'Thinking…'],
  verifying: ['正在读回屏幕与栈…', 'Reading the display and stack…'],
  manual: ['正在查阅 HP 50g 手册…', 'Searching the HP 50g manual…'],
} as const;

export function status(code: keyof typeof statusText, language?: Language) {
  return { type: 'status', code, message: statusText[code][language === 'en' ? 1 : 0] } as const;
}
