// 每个字母使用一次 ALPHA，映射取自 HP 50g 键帽。
const letters = [
  'soft1', 'soft2', 'soft3', 'soft4', 'soft5', 'soft6',
  'apps', 'mode', 'toolbox', 'variables', 'store', 'next',
  'history', 'evaluate', 'quote', 'symbolic', 'power', 'squareRoot',
  'sine', 'cosine', 'tangent', 'exponent', 'negate', 'variable', 'reciprocal', 'divide',
]
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

export function entryKeys(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 100) {
    throw new Error('单项 RPN 输入不能超过 100 个字符')
  }
  const text = value.trim()
  if (/^[A-Z][A-Z0-9]{0,23}$/.test(text)) {
    const keys = [...text].flatMap(char => /[A-Z]/.test(char)
      ? ['alpha', letters[char.charCodeAt(0) - 65]!]
      : [digits[Number(char)]!])
    return [...keys, 'enter']
  }
  const list = /^\{\s*(\d+(?:\s+\d+)*)\s*\}$/.exec(text)
  if (!list) {
    throw new Error('需要非负整数列表或大写字母数字命令')
  }
  const numberText = list[1]!.replace(/\s+/g, ' ')
  const keys = [...numberText].map(char => char === ' ' ? 'space' : digits[Number(char)]!)
  // 左 Shift 的单次 tap + ADD 在 RPN 中插入配对列表括号；ENTER 自动结束。
  return ['leftShift', 'add', ...keys, 'enter']
}
