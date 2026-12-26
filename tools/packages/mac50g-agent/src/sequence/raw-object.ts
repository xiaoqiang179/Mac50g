import { numberKeys } from '../number-entry.js';
import { encodeObject } from './object.js';

const digits = new Map(Array.from('0123456789', c => [numberKeys(c)[0], c]));
digits.set('decimal', '.');

// Recover a single complete numeric object for draft review. The compiler handles
// commands, shift prefixes, and step boundaries.
export function decodeRawObject(keys: readonly string[]): string | undefined {
  if (keys.at(-1) !== 'enter') return;
  let i = 0;
  function take(...path: string[]): boolean {
    if (!path.every((key, offset) => keys[i + offset] === key)) return false;
    i += path.length;
    return true;
  }

  // Apply sign changes at the end of each mantissa and exponent. Keep all digits and the decimal point
  // without converting to floats.
  function magnitude(): string {
    let text = '';
    while (digits.has(keys[i])) text += digits.get(keys[i++]);
    if (take('negate')) text = '-' + text;
    // numberKeys prefixes a zero to leading-dot decimals up to 100 characters.
    // At the limit omit only that optional zero.
    return text.length > 100 ? text.replace(/^(-?)0\./, '$1.') : text;
  }
  function number(): string {
    const value = magnitude();
    return take('exponent') ? value + 'E' + magnitude() : value;
  }
  function scalar(nested: boolean): string {
    if (!take('leftShift', 'subtract')) return number();
    const real = number();
    if (!take('rightShift', 'space')) return '';
    const imaginary = number();
    if (nested && !take('right')) return '';
    return '(' + real + ',' + imaginary + ')';
  }
  function row(): string {
    const cells = [scalar(true)];
    while (take('space')) cells.push(scalar(true));
    return cells.join(' ');
  }

  let text: string;
  if (take('leftShift', 'add')) text = '{' + row() + '}';
  else if (take('leftShift', 'multiply')) {
    if (take('leftShift', 'multiply')) {
      const rows = [row()];
      while (take('right', 'leftShift', 'multiply')) rows.push(row());
      text = '[[' + rows.join('][') + ']]';
    } else text = '[' + row() + ']';
  } else text = scalar(false);

  // Require agreement with the production encoder. Never drop or insert
  // keys or relax precision or shape checks.
  if (!text || i !== keys.length - 1) return;
  try {
    const encoded = encodeObject(text).keys;
    if (encoded.length === keys.length && encoded.every((key, index) => key === keys[index])) return text;
  } catch {
    return;
  }
}
