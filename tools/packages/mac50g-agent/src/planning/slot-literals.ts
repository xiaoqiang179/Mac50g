import { canonicalExpression } from '../limit-expression.js';
import type { SlotType } from './catalog.js';
import type { Understanding } from './intent.js';
import { matrixRows, sizePattern, sizeReply } from './matrix-literal.js';

export type Entity = Understanding['entities'][number];
const number = /^[+−-]?\d+(?:\.\d+)?$/;
const mode = /(?<![a-z_])(?:RPN|ALG)(?![a-z_])|逆波兰|代数模式/gi;
const decimal = (value: string) => value.replaceAll('−', '-');

// 不准把绝对值、小数片段、科学记数法的尾数或指数当作原文给出的独立数字。
function wholeNumber(original: string, start: number, length: number) {
  const before = original.slice(0, start);
  const after = original.slice(start + length);
  return !/[\d.]$|[−+^±-]\s*$|\d[eE]$/.test(before) &&
    !/^\d|^\.\d|^[eE][+−-]?\d|^\s*[万亿%％²³]/.test(after);
}

export function locate(original: string, source: string, occurrence?: number, occupied: Entity[] = []) {
  if (!source) return -1;
  let start = -1;
  let count = 0;
  while ((start = original.indexOf(source, start + 1)) !== -1) {
    if (occurrence && ++count !== occurrence) continue;
    if (number.test(source) && !wholeNumber(original, start, source.length)) continue;
    if (occupied.some(e => start >= e.start && start < e.start + e.source.length)) continue;
    return start;
  }
  return -1;
}

// 旧单轮提案没有实体时，仅接受唯一的完整字面值。表达式和变量不能由这里补齐。
export function uniqueLiteral(text: string, role: string, type: SlotType): Entity | undefined {
  const pattern = type === 'mode' ? mode : type === 'matrix' ? /\[\[.*?\]\]/gs
    : type === 'decimal' ? /[+−-]?\d+(?:\.\d+)?/g
    : type === 'dimension' ? new RegExp(sizePattern, 'gi') : undefined;
  if (!pattern) return;
  const matches = [...text.matchAll(pattern)];
  if (matches.length === 1) return { role, source: matches[0][0], start: matches[0].index! };
}

const squareNoun = /方阵|随机行列式|square matrix/i;

export function squareContext(text: string) {
  return squareNoun.test(text);
}

// 方阵的输入名称可能含有命令名。只对输入片段末尾的定语消歧，后面的独立计算必须原样保留。
const squareQualifier = new RegExp('(?:' + squareNoun.source + ')(?=\\s*的$)', 'i');
export function withoutSquareQualifier(text: string, input: string) {
  return text.replace(input, () => input.replace(squareQualifier, ' '));
}

export function readShape({ original, turns }: Understanding, { source, start }: Entity, context: string) {
  if (!wholeNumber(original, start, source.length)) return;
  const complete = sizePattern.exec(source)?.[0] === source;
  // 单报阶数只在前文已指定方阵，且被绑定为完整的一轮补参时才有两维含义。
  if (!complete) {
    if (!turns || !squareContext(context) || !/^(?:\d+|[一二三四五六七八九十])$/.test(source)) return;
    if (!turns.some((t, i) => i > 0 && t === source && turns.slice(0, i).join('\n').length + 1 === start)) return;
  }
  const size = sizeReply(source);
  if (size && (size.rows === size.cols || !squareContext(context))) {
    return { rows: String(size.rows), cols: String(size.cols) };
  }
}

export function literal(type: SlotType, original: string, { source, start }: Entity): string | undefined {
  const before = original.slice(0, start);
  const after = original.slice(start + source.length);
  switch (type) {
    case 'expression':
      if (/[a-z_\d]$|\(\s*$/i.test(before) || /^[a-z_\d]|^\s*\)/i.test(after)) return;
      return source === '正弦曲线' ? 'SIN(X)' : canonicalExpression(source);
    case 'decimal':
      if (number.test(source) && wholeNumber(original, start, source.length)) return decimal(source);
      return;
    case 'variable':
      if (/^[a-z]$/i.test(source) && !/[a-z_\d]$/i.test(before) && !/^[a-z_\d]/i.test(after)) return source.toUpperCase();
      return;
    case 'mode': {
      if (!/^(?:(?:RPN|ALG|逆波兰)(?:\s*模式)?|代数模式)$/i.test(source)) return;
      if (/^[a-z]/i.test(source) && (/[a-z_\d]$/i.test(before) || /^[a-z_\d]/i.test(after))) return;
      return /RPN|逆波兰/i.test(source) ? 'RPN' : 'ALG';
    }
    case 'matrix':
      if (/\[\s*$/.test(before) || /^\s*\]/.test(after)) return;
      try { matrixRows(source); } catch { return; }
      return decimal(source);
    case 'dimension':
      if (/^(?:\d+|[一二三四五六七八九十])$/.test(source) && wholeNumber(original, start, source.length)) {
        return String(sizeReply(source)!.rows);
      }
  }
}
