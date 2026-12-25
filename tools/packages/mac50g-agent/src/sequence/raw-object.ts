import { numberKeys } from '../number-entry.js';
import { encodeObject } from './object.js';

const digits = new Map(Array.from('0123456789', c => [numberKeys(c)[0], c]));
digits.set('decimal', '.');

// 只为审阅草稿还原一个完整数值对象。命令、移位前缀和跨步边界由编译器处理。
export function decodeRawObject(keys: readonly string[]): string | undefined {
  if (keys.at(-1) !== 'enter') return;
  let i = 0;
  function take(...path: string[]): boolean {
    if (!path.every((key, offset) => keys[i + offset] === key)) return false;
    i += path.length;
    return true;
  }

  // 尾数和指数各自在末尾按正负键。保留全部数字和小数点，不经过浮点转换。
  function magnitude(): string {
    let text = '';
    while (digits.has(keys[i])) text += digits.get(keys[i++]);
    if (take('negate')) text = '-' + text;
    // numberKeys 对最多 100 字符的 .小数 自动补 0，达到上限时仅去掉这个可省略的零。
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

  // 以正式编码器为准，禁止忽略多余键、补齐缺键或放宽精度与形状限制。
  if (!text || i !== keys.length - 1) return;
  try {
    const encoded = encodeObject(text).keys;
    if (encoded.length === keys.length && encoded.every((key, index) => key === keys[index])) return text;
  } catch {
    return;
  }
}
