import { numberKeys } from '../number-entry.js';
import { matrixEntryRows } from '../planning/matrix.js';
import { entryKeys } from '../rpn-entry.js';
import { parseLiteral } from './input.js';

export interface EncodedObject {
  kind: NonNullable<ReturnType<typeof parseLiteral>>['kind'];
  text: string;
  keys: string[];
  shape?: number[];
  elements?: string[];
  names?: string[];
}

// HP 50g 用户指南 PDF 61。只对指数做整数运算，尾数始终保留原始数字。
// 精确模式的整数不受实数精度限制，但复数的两个分量总是按实数存储。
function digits(text: string, real = false): string[] {
  const [mantissa, exponent] = text.split(/[Ee]/);
  const keys = numberKeys(mantissa).slice(0, -1);
  if (!real && exponent === undefined && !mantissa.includes('.')) return keys;

  const [whole, fraction = ''] = mantissa.replace(/^[+−-]/, '').split('.');
  const value = whole + fraction;
  const first = value.search(/[1-9]/);
  if (first >= 0 && value.slice(first).replace(/0+$/, '').length > 12) {
    throw new Error('实数超过 12 位有效数字，录入会损失精度');
  }
  if (exponent !== undefined) keys.push('exponent', ...numberKeys(exponent).slice(0, -1));
  const power = BigInt((exponent ?? '0').replace('−', '-')) + BigInt(first < 0 ? 0 : whole.length - first - 1);
  if (power < -499n || power > 499n) throw new Error('实数的规范化指数超出 −499 至 499');
  return keys;
}

function scalar(text: string, nested: boolean): string[] {
  if (!text.startsWith('(')) return digits(text);
  const [re, im] = text.slice(1, -1).split(',');
  // 配对括号由 ROM 插入。嵌在容器中时先退出复数括号，避免下一元素落入虚部。
  return ['leftShift', 'subtract', ...digits(re.trim(), true), 'rightShift', 'space',
    ...digits(im.trim(), true), ...(nested ? ['right'] : [])];
}

const operations = new Map([
  ['+', ['add']], ['-', ['subtract']], ['−', ['subtract']], ['*', ['multiply']], ['×', ['multiply']],
  ['/', ['divide']], ['÷', ['divide']], ['^', ['power']], ['=', ['rightShift', 'negate']],
  ['<', ['rightShift', 'variable']], ['>', ['rightShift', 'reciprocal']],
  ['(', ['leftShift', 'subtract']], [')', ['right']],
]);

// 仅允许能在引号中直接输入、自动插入配对括号的内建单参数函数。
const functions = new Map([
  ['SIN', ['sine']], ['COS', ['cosine']], ['TAN', ['tangent']], ['SQRT', ['squareRoot']],
  ['ASIN', ['leftShift', 'sine']], ['ACOS', ['leftShift', 'cosine']], ['ATAN', ['leftShift', 'tangent']],
  ['LN', ['rightShift', 'power']], ['LOG', ['rightShift', 'exponent']], ['ABS', ['leftShift', 'divide']],
]);

function nameKeys(name: string): string[] {
  // 不把 ROM 命令当名字，也不靠大小写归一化猜测用户变量。X 用字母键，避免依赖 CAS 的 VX。
  if (!/^[A-Za-z]\d*$/.test(name) || name === 'e' || name === 'i') {
    throw new Error('变量名只支持单个英文字母和可选数字后缀，不能使用常量或命令名');
  }
  const keys = entryKeys(name.toUpperCase()).slice(0, -1);
  if (/^[a-z]/.test(name)) keys.splice(1, 0, 'leftShift');
  return keys;
}

function quoted(tokens: string[], isName: boolean) {
  const names = new Set<string>();
  const keys = ['quote'];
  let expression = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (/^[.\d]/.test(token)) keys.push(...digits(token));
    else if (/^[A-Za-z]/.test(token) && tokens[i + 1] === '(') {
      const fn = functions.get(token);
      if (!fn) throw new Error('此函数没有可核实的代数输入路径');
      keys.push(...fn);
      expression = true;
      i++;
    } else if (operations.has(token)) {
      // ROM 会把 '+X' 折回名字 X，不能按代数式推演后续步骤。
      const previous = tokens[i - 1];
      if (token === '+' && (!previous || (operations.has(previous) && previous !== ')'))) {
        throw new Error('代数式不支持一元正号');
      }
      keys.push(...operations.get(token)!);
      if (token !== '(' && token !== ')') expression = true;
    } else {
      keys.push(...nameKeys(token));
      names.add(token);
    }
  }
  // 单独给数值加引号不会产生代数对象，不能给后续步骤承诺错误的类型。
  if (!isName && !expression) throw new Error('请直接提交数值或变量名，不能用冗余引号或括号当作代数式');
  return { keys: [...keys, 'enter'], names: [...names] };
}

export function encodeObject(text: string): EncodedObject {
  const literal = parseLiteral(text);
  if (!literal) throw new Error('需要单个完整的 HP 对象，矩阵必须各行等宽');
  const { kind } = literal;
  if ('tokens' in literal) return { kind, text, ...quoted(literal.tokens, kind === 'name') };
  if ('rows' in literal) {
    const elements = literal.rows.flat();
    const shape = kind === 'matrix' ? [literal.rows.length, literal.rows[0].length] : [elements.length];
    const cell = (value: string) => scalar(value, true);
    if (kind === 'matrix') {
      return { kind, text, shape, elements, keys: matrixEntryRows(literal.rows, cell).flat() };
    }
    const keys = ['leftShift', kind === 'list' ? 'add' : 'multiply'];
    for (const [index, value] of elements.entries()) {
      if (index) keys.push('space');
      keys.push(...cell(value));
    }
    return { kind, text, shape, elements, keys: [...keys, 'enter'] };
  }
  return { kind, text, keys: [...scalar(text, false), 'enter'] };
}
