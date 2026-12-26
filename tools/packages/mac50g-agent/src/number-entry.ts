const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

// Avoid JS floats to preserve every digit and the decimal point that distinguishes reals from integers.
export function numberKeys(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 100) throw new Error('请传入不超过 100 个字符的十进制字符串')
  const text = value.trim().replace(/^−/, '-')
  if (!decimal.test(text)) throw new Error('仅支持单个十进制数，可含正负号和小数点，不含千分位、指数或运算符')
  const magnitude = text.replace(/^[+-]/, '').replace(/^\./, '0.')
  const keys = Array.from(magnitude, c => c === '.' ? 'decimal' : digits[c.charCodeAt(0) - 48]!)
  if (text.startsWith('-')) keys.push('negate')
  return [...keys, 'enter']
}
