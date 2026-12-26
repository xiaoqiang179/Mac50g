import { SequenceProblem } from './sequence/diagnostic.js';

const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

// Avoid JS floats to preserve every digit and the decimal point that distinguishes reals from integers.
export function numberKeys(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 100) throw new SequenceProblem('numberLength')
  const text = value.trim().replace(/^−/, '-')
  if (!decimal.test(text)) throw new SequenceProblem('decimal')
  const magnitude = text.replace(/^[+-]/, '').replace(/^\./, '0.')
  const keys = Array.from(magnitude, c => c === '.' ? 'decimal' : digits[c.charCodeAt(0) - 48]!)
  if (text.startsWith('-')) keys.push('negate')
  return [...keys, 'enter']
}
