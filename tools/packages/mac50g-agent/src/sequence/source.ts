import { AuthorizationDenied } from '../authorization.js';
import { dimensions, sizePattern } from '../planning/matrix-literal.js';
import { parseLiteral } from './input.js';

// 由本机控制器传入剩余授权，不能从模型的 steps、手册或可见历史中恢复默认值和已核实对象。
export type InputSource =
  | { kind: 'user'; start: number; text: string }
  | { kind: 'default' | 'verified'; id: string; text: string };

export interface InputGrant {
  value: string;
  source: InputSource;
}

const signs = (s: string) => s.replaceAll('−', '-');
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/;

// 定位和复核都使用完整序数。只看末两位选择后缀，避免长整数转成 JS 数值时丢失精度。
export function ordinalAt(intent: string, start: number, digits: string): string | undefined {
  if (!/^\d+$/.test(digits)) return;
  const suffix = /1[123]$/.test(digits) ? 'th' : ['th', 'st', 'nd', 'rd'][Number(digits.at(-1))] ?? 'th';
  const text = intent.slice(start, start + digits.length + suffix.length);
  if (text.toLowerCase() === digits + suffix) return text;
}

function completeNumber(prefix: string, number: string, suffix: string) {
  // 区分中缀减号与负号。不能把 1.20、-17、3E-5 或带数量级的数截成局部操作数。
  if (/[\w.]$/.test(prefix) || /^[\w.]|^\s*[万亿%]/.test(suffix)) return false;
  if ((/\d,$/.test(prefix) && /^\d{3}(?!\d)/.test(number)) || /^,\d{3}(?!\d)/.test(suffix)) return false;
  if (/[\d.]\s*[Ee]\s*[+-]?\s*$/.test(prefix) || /^\s*[Ee]\s*[+-]?\s*\d/.test(suffix)) return false;
  if (/^[+-]/.test(number) && /(?:[\d.)\]]|\b[A-Za-z])\s*$/.test(prefix)) return false;
  return !/[+-]\s*$/.test(prefix) || /[\d.)\]]\s*[+-]\s*$/.test(prefix);
}

function expression(source: string) {
  // 先分词再逐项比对，不直接删空格。否则 x 1、1 .5 会被合成原题没有的名称或数值。
  const expanded = source.replaceAll('×', '*').replaceAll('÷', '/')
    .replaceAll('²', '^2').replaceAll('³', '^3')
    .replace(/(^|[+(=<>-]) *(\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?(?=[A-DF-Za-df-z])/g, '$&*');
  const literal = parseLiteral("'" + expanded + "'");
  return literal && 'tokens' in literal ? literal.tokens : undefined;
}

function literal(source: string, value: string) {
  if (source === value) return true;
  if (value.startsWith("'")) {
    const body = source.startsWith("'") && source.endsWith("'") ? source.slice(1, -1) : source;
    const actual = expression(body);
    const proposed = expression(value.slice(1, -1));
    return !!actual && actual.length === proposed?.length && actual.every((token, i) => token === proposed[i]);
  }
  if (value.startsWith('(')) {
    const pair = /^\( *([+-]?(?:\d+(?:\.\d*)?|\.\d+)) *([+-]) *((?:\d+(?:\.\d*)?|\.\d+))i *\)$/.exec(source);
    if (pair) return value.replaceAll(' ', '') === '(' + pair[1] + ',' + (pair[2] === '-' ? '-' : '') + pair[3] + ')';
  }
  if (value.startsWith('{')) {
    const match = sizePattern.exec(source);
    if (match?.[0] === source) {
      const { rows, cols } = dimensions(match);
      return Number.isSafeInteger(rows) && Number.isSafeInteger(cols) &&
        value.replace(/[ ,]+/g, ' ').replace('{ ', '{').replace(' }', '}') === '{' + rows + ' ' + cols + '}';
    }
  }
  // 两端都必须先是同类的完整对象，才能把数组分隔逗号与空格视作等价。
  if (!/^[{[(]/.test(value) || !parseLiteral(source) || !parseLiteral(value)) return false;
  const normalize = (s: string) => s.replace(/[ ,]+/g, ' ').replace(/([({\[]) | (?=[)}\]])/g, '$1').replace(/\] \[/g, '][');
  return normalize(source) === normalize(value);
}

export function validSource(intent: string, grant: InputGrant): boolean {
  const { source, value } = grant;
  if (source.kind !== 'user') {
    return (source.kind === 'default' || source.kind === 'verified') && !!source.id.trim() && source.text === value;
  }
  const { start, text } = source;
  const end = start + text.length;
  if (!text || !Number.isSafeInteger(start) || start < 0 || intent.slice(start, end) !== text) return false;
  // 仅在判断边界时折叠全角标点。授权值本身仍逐字符核对，不能把上标、全角数字改写为操作数。
  const before = signs(intent.slice(0, start).normalize('NFKC'));
  const after = signs(intent.slice(end).normalize('NFKC'));
  const ordinal = text !== value && ordinalAt(intent, start, value) === text;
  const original = ordinal ? value : signs(text);
  // 数组的一行、列表的一项没有单独的录入许可。普通算式的括号仍允许逐个取数。
  let depth = 0;
  for (const char of before) {
    if (char === '[' || char === '{') depth++;
    if (char === ']' || char === '}') depth = Math.max(0, depth - 1);
  }
  if (depth && /[\]}]/.test(after)) return false;
  if (/[‐‑‒–—]\s*$/.test(before) || /^\s*[²³]/.test(intent.slice(end))) return false;
  if (decimal.test(original)) {
    // 序数后的句号不是小数点。其余数字边界、符号和容器限制与普通整数一致。
    const suffix = ordinal ? after.replace(/^\.(?=\s|$)/, '') : after;
    if (!completeNumber(before, original, suffix) || value.startsWith("'")) return false;
    // 明确写在代数对象内的常数不能脱离引号再作为独立数字录入。
    const open = before.lastIndexOf("'");
    const close = after.indexOf("'");
    if (open >= 0 && close >= 0 && parseLiteral(before.slice(open) + original + after.slice(0, close + 1))) return false;
  } else if (sizePattern.exec(original)?.[0] === original) {
    if (!completeNumber(before, original, after) ||
        /[一二三四五六七八九十百千乘×*]\s*$/.test(before) || /^\s*[一二三四五六七八九十百千乘×*]/.test(after)) return false;
  }
  // 允许完整的代数式和独立指定的变量，不得用长式内的单项、分子或函数参数代替原式。
  if (value.startsWith("'") && (/[\w.]$|[+*/^=<>×÷()-]\s*$/.test(before) ||
      /^\w|^\.\d|^\s*[+*/^=<>×÷()-]/.test(after))) return false;
  return literal(original, signs(value));
}

function overlap(a: InputSource, b: InputSource) {
  if (a.kind === 'user' && b.kind === 'user') {
    return a.start < b.start + b.text.length && b.start < a.start + a.text.length;
  }
  return a.kind !== 'user' && b.kind !== 'user' && a.kind === b.kind && a.id === b.id;
}

export function inputLedger(intent: string, grants: readonly InputGrant[]) {
  const used: InputSource[] = [];
  // 副本只在本次整段预检中使用。后缀被拒绝不得消费真正的输入次数。
  return (value: string) => {
    const index = grants.findIndex(grant => grant.value === value && validSource(intent, grant) &&
      !used.some(previous => overlap(previous, grant.source)));
    if (index < 0) throw new AuthorizationDenied('输入缺少完整出处、与原值不符或已用过这次录入许可。');
    const source = grants[index].source;
    used.push(source);
    return { index, source: { ...source } };
  };
}
