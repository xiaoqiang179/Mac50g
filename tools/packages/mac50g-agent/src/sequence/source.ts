import { AuthorizationDenied } from '../authorization.js';
import { dimensions, sizePattern } from '../planning/matrix-literal.js';
import { sequenceStepSchema } from './input.js';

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

function completeNumber(before: string, number: string, after: string) {
  // 区分中缀减号与负号。不能把 1.20、-17、3E-5 或带数量级的数截成局部操作数。
  const prefix = signs(before);
  if (/[\d.A-Za-z_]$/.test(prefix) || /^\d|^\.\d|^[Ee][+−-]?\d|^\s*[万亿%％²³]/.test(after)) return false;
  if (/^[+-]/.test(number) && /[\d.)\]]\s*$/.test(prefix)) return false;
  if (/[+-]\s*$/.test(prefix) && !/[\d)\]]\s*[+-]\s*$/.test(prefix)) return false;
  return !/\d[Ee][+-]?\s*$/.test(prefix);
}

function expression(source: string) {
  // 只展开书写差异，括号、结合顺序、变量大小写和数字原文都参与比较。
  return signs(source).replaceAll('×', '*').replaceAll('÷', '/')
    .replaceAll('²', '^2').replaceAll('³', '^3')
    .replace(/(\d)(?=[A-DF-Z])/g, '$1*').replace(/ +/g, '');
}

function literal(source: string, value: string) {
  if (source === value) return true;
  if (value.startsWith("'")) {
    const body = source.startsWith("'") && source.endsWith("'") ? source.slice(1, -1) : source;
    if (/\d +\d|[A-Z] +[A-Z0-9]/.test(body)) return false;
    return expression(body) === expression(value.slice(1, -1));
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
  if (!/^[{[(]/.test(value) || !sequenceStepSchema.safeParse({ push: source }).success) return false;
  const normalize = (s: string) => s.replace(/[ ,]+/g, ' ').replace(/([({\[]) | (?=[)}\]])/g, '$1').replace(/\] \[/g, '][');
  return normalize(source) === normalize(value);
}

function valid(intent: string, grant: InputGrant): boolean {
  const { source, value } = grant;
  if (source.kind !== 'user') {
    return (source.kind === 'default' || source.kind === 'verified') && !!source.id.trim() && source.text === value;
  }
  const { start, text } = source;
  const end = start + text.length;
  if (!text || !Number.isSafeInteger(start) || start < 0 || intent.slice(start, end) !== text) return false;
  const before = intent.slice(0, start);
  const after = intent.slice(end);
  const original = signs(text);
  if (decimal.test(original) || sizePattern.exec(original)?.[0] === original) {
    if (!completeNumber(before, original, after)) return false;
  } else if (value.startsWith("'") && (/[A-Za-z0-9_.]$/.test(before) || /^[A-Za-z0-9_]/.test(after))) return false;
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
    const index = grants.findIndex(grant => grant.value === value && valid(intent, grant) &&
      !used.some(previous => overlap(previous, grant.source)));
    if (index < 0) throw new AuthorizationDenied('输入缺少完整出处、与原值不符或已用过这次录入许可。');
    const source = grants[index].source;
    used.push(source);
    return { index, source: { ...source } };
  };
}
