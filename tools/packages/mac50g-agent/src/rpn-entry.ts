import { SequenceProblem } from './sequence/diagnostic.js';

// Use ALPHA once per letter, following the HP 50g key legends.
const letters = [
  'soft1', 'soft2', 'soft3', 'soft4', 'soft5', 'soft6',
  'apps', 'mode', 'toolbox', 'variables', 'store', 'next',
  'history', 'evaluate', 'quote', 'symbolic', 'power', 'squareRoot',
  'sine', 'cosine', 'tangent', 'exponent', 'negate', 'variable', 'reciprocal', 'divide',
]
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

export function entryKeys(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 100) {
    throw new SequenceProblem('entryLimit')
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
    throw new SequenceProblem('rpnEntry')
  }
  const numberText = list[1]!.replace(/\s+/g, ' ')
  const keys = [...numberText].map(char => char === ' ' ? 'space' : digits[Number(char)]!)
  // In RPN, tapping left Shift then ADD inserts paired list braces. ENTER closes the entry.
  return ['leftShift', 'add', ...keys, 'enter']
}
