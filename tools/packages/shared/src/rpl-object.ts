/**
 * HP 50g RPL 解码：原始 nibbles → 栈对象文字，公式和数组另可生成 LaTeX。
 *
 * 结构与地址表来源见 docs/reference/HP50G_RPL_COMMAND_TABLE.md（真实 ROM 2.15，
 * SHA-256 b01c13e2…f1ca，经真实计算器实验验证）。只做确定性解码：
 * 遇到未收录的地址或结构时返回明确的 error，不猜测、不产出可能错误的公式。
 */

import { decimalText, integerText, realConstant } from './rpl-number.js';

/** nibble 位序：nibbles[0] 是最低位（与内核 hpemu48_rpl_pack_nibbles 一致）。 */
function pack(nibbles: ArrayLike<number>, offset: number, count: number): number {
  let value = 0;
  for (let i = 0; i < count; i += 1) {
    value += nibbles[offset + i] * 2 ** (4 * i);
  }
  return value;
}

/** RPL prolog 常量（Emu48 Plus RPL.C，已与真实栈对象交叉验证）。 */
export const RPL_PROLOG = {
  DOINT: 0x02614,
  DOMATRIX: 0x02686,
  DOBINT: 0x02911,
  DOREAL: 0x02933,
  DOCMP: 0x02977,
  DOARRY: 0x029e8,
  DOCSTR: 0x02a2c,
  DOLIST: 0x02a74,
  DOSYMB: 0x02ab8,
  DOEXT: 0x02ada,
  DOCOL: 0x02d9d,
  DOIDNT: 0x02e48,
  DOLAM: 0x02e6d,
  DOROMP: 0x02e92,
  SEMI: 0x0312b,
} as const;

/**
 * ROM 内的小整数常量对象：代数对象里以裸地址引用，**不是命令**。
 * 实测 `'X^N'`（N=0..9）得到下表；N=1..9 满足 `0x273B6 + (N-1)*12`。
 */
export const RPL_ROM_CONSTANTS: Readonly<Record<number, string>> = {
  0x273ab: '0',
  0x273b6: '1',
  0x273c2: '2',
  0x273ce: '3',
  0x273da: '4',
  0x273e6: '5',
  0x273f2: '6',
  0x273fe: '7',
  0x2740a: '8',
  0x27416: '9',
  // 负整数常量位于 0 之前，步长 12；ROM bank 1 对象均以 DOINT + 符号 nibble 9 验证。
  0x2739f: '-1',
  0x27393: '-2',
  0x27387: '-3',
  0x2737b: '-4',
  0x2736f: '-5',
  0x27363: '-6',
  0x27357: '-7',
  0x2734b: '-8',
  0x2733f: '-9',
};

/**
 * ROM 内的符号常量对象：在代数对象里同样以裸地址引用，不是命令入口表成员。
 * 0x39AC7 来自真实 ROM 计算 `∫(0,1,X^4*(1-X)^4/(1+X^2),'X')` 返回的
 * `-(7·π−22)/7` 对象；该地址在代数流中对应屏幕上的 π。
 */
export const RPL_ROM_SYMBOL_CONSTANTS: Readonly<Record<number, string>> = {
  0x39ac7: 'π',
};

export interface RPLCommandInfo {
  /** 命令名，用于公式展示。 */
  name: string;
  /** 元数（取自符号元数据的偏移 5）。 */
  arity: number;
  /** 一元函数在公式里的写法，`#` 为操作数占位。 */
  latex?: string;
}

/** 内建命令：Saturn ROM 地址 → 命令信息（符号元数据，物理起点 nibble 0x17DC3A）。 */
export const RPL_BUILTIN_COMMANDS: Readonly<Record<number, RPLCommandInfo>> = {
  0x3abfd: { name: 'FACT', arity: 1, latex: '\\operatorname{FACT}\\left(#\\right)' },
  0x398b9: { name: '=', arity: 2 },
  0x39f49: { name: '/', arity: 2 },
  0x3a097: { name: '^', arity: 2 },
  0x3a9b7: { name: 'EXP', arity: 1, latex: 'e^{#}' },
  0x3ca07: { name: 'AND', arity: 2 },
  0x3ca8d: { name: 'OR', arity: 2 },
  0x3cb7a: { name: 'XOR', arity: 2 },
  0x3d258: { name: '∂', arity: 2 },
  0x39b58: { name: '+', arity: 2 },
  0x39cfc: { name: '-', arity: 2 },
  0x39de8: { name: '*', arity: 2 },
  0x3cd21: { name: '≠', arity: 2 },
  0x3ce42: { name: '<', arity: 2 },
  0x3cee1: { name: '>', arity: 2 },
  0x3cf80: { name: '≤', arity: 2 },
  0x3d01f: { name: '≥', arity: 2 },
  0x39976: { name: 'NEG', arity: 1 },
  0x39a07: { name: 'ABS', arity: 1, latex: '\\left|#\\right|' },
  0x3d47e: { name: '∫', arity: 4 },
  0x3a442: { name: 'SQRT', arity: 1, latex: '\\sqrt{#}' },
  0x3d503: { name: 'Σ', arity: 4 },
  0x3a57c: { name: 'SIN', arity: 1, latex: '\\sin\\left(#\\right)' },
  0x3a5d0: { name: 'COS', arity: 1, latex: '\\cos\\left(#\\right)' },
  0x3a624: { name: 'TAN', arity: 1, latex: '\\tan\\left(#\\right)' },
  0x3a756: { name: 'ASIN', arity: 1, latex: '\\arcsin\\left(#\\right)' },
  0x3a7dc: { name: 'ACOS', arity: 1, latex: '\\arccos\\left(#\\right)' },
  0x3a844: { name: 'ATAN', arity: 1, latex: '\\arctan\\left(#\\right)' },
  0x3a678: { name: 'SINH', arity: 1, latex: '\\sinh\\left(#\\right)' },
  0x3a6c2: { name: 'COSH', arity: 1, latex: '\\cosh\\left(#\\right)' },
  0x3a70c: { name: 'TANH', arity: 1, latex: '\\tanh\\left(#\\right)' },
  0x3a88e: { name: 'ASINH', arity: 1, latex: '\\operatorname{asinh}\\left(#\\right)' },
  0x3a8d8: { name: 'ACOSH', arity: 1, latex: '\\operatorname{acosh}\\left(#\\right)' },
  0x3a94f: { name: 'ATANH', arity: 1, latex: '\\operatorname{atanh}\\left(#\\right)' },
  0x3a4ef: { name: 'SQ', arity: 1 },
  0x3aa73: { name: 'LOG', arity: 1, latex: '\\log\\left(#\\right)' },
  0x3aae5: { name: 'ALOG', arity: 1, latex: '10^{#}' },
  0x3aa01: { name: 'LN', arity: 1, latex: '\\ln\\left(#\\right)' },
  0x3a32b: { name: 'INV', arity: 1 },
  0x3ac3d: { name: 'IP', arity: 1, latex: '\\operatorname{IP}\\left(#\\right)' },
  0x3ac87: { name: 'FP', arity: 1, latex: '\\operatorname{FP}\\left(#\\right)' },
  0x3ad65: { name: 'XPON', arity: 1, latex: '\\operatorname{XPON}\\left(#\\right)' },
  0x3ab6f: { name: 'EXPM', arity: 1, latex: '\\operatorname{EXPM}\\left(#\\right)' },
  0x3a3ee: { name: 'SIGN', arity: 1, latex: '\\operatorname{SIGN}\\left(#\\right)' },
  0x3ad1b: { name: 'CEIL', arity: 1, latex: '\\lceil #\\rceil' },
  0x3acd1: { name: 'FLOOR', arity: 1, latex: '\\lfloor #\\rfloor' },
  0x3b02e: { name: 'MANT', arity: 1, latex: '\\operatorname{MANT}\\left(#\\right)' },
  0x3a390: { name: 'ARG', arity: 1, latex: '\\arg\\left(#\\right)' },
  0x39a6c: { name: 'CONJ', arity: 1, latex: '\\overline{#}' },
  0x3b819: { name: 'RE', arity: 1, latex: '\\Re\\left(#\\right)' },
  0x3b87e: { name: 'IM', arity: 1, latex: '\\Im\\left(#\\right)' },
  0x3cb13: { name: 'NOT', arity: 1 },
  0x3ae2b: { name: 'MIN', arity: 2 },
  0x3ada5: { name: 'MAX', arity: 2 },
  0x3b477: { name: 'PERM', arity: 2 },
  0x3b423: { name: 'COMB', arity: 2 },
  0x3aeb1: { name: 'RND', arity: 2 },
  0x3af3e: { name: 'TRNC', arity: 2 },
};

/**
 * 库命令：`DOROMP` 携带 (库号, 命令号)，地址不在命令入口表内。
 * 键格式 `库号:命令号`（各 3 nibbles 的十六进制小写，无前导零）。
 */
export const RPL_LIBRARY_COMMANDS: Readonly<Record<string, RPLCommandInfo>> = {
  '314:28': { name: 'QUOT', arity: 2 },
  '314:2a': { name: 'REMAINDER', arity: 2 },
  '314:2c': { name: 'GCD', arity: 2 },
  '314:2d': { name: 'LCM', arity: 2 },
  'de:4': { name: 'PSI', arity: 2 },
  'de:7': { name: 'GAMMA', arity: 1, latex: '\\Gamma\\left(#\\right)' },
};

export type RPLNode =
  | { kind: 'name'; name: string }
  | { kind: 'number'; text: string }
  | { kind: 'command'; info: RPLCommandInfo; args: RPLNode[] }
  | { kind: 'vector'; items: RPLNode[] }
  | { kind: 'matrix'; rows: RPLNode[][] };

export interface RPLDecodeResult {
  /** 对象类别；`unsupported` 表示不是代数对象或未接入解码。 */
  objectType: 'algebraic' | 'matrix' | 'vector' | 'unsupported';
  /** 线性公式，例如 `SIN(X)+2`。 */
  formula?: string;
  /** LaTeX 形式。 */
  latex?: string;
  /** 无法转换时的原因；此时不给出 formula/latex。 */
  error?: string;
}

/** 从 `read_stack` 返回的 base64 nibbles 还原 nibble 数组（每字节一个 nibble）。 */
export function nibblesFromBase64(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

export interface DecodedRPLObject {
  type: 'integer' | 'real' | 'complex' | 'name' | 'algebraic' | 'list' | 'vector' | 'matrix' | 'string';
  value: string;
}

// Buffer.from(base64) 会忽略非法字符，甚至把截断的末尾当成合法数据。设备固定发标准填充形式。
function readNibbles(base64: string): Uint8Array | undefined {
  if (typeof base64 !== 'string' || base64.length % 4 !== 0) return undefined;
  const bytes = Buffer.from(base64, 'base64');
  return bytes.toString('base64') === base64 ? bytes : undefined;
}

function readText(nibbles: Uint8Array, offset: number, length: number): string {
  let text = '';
  for (let i = 0; i < length; i += 1) {
    text += String.fromCharCode(pack(nibbles, offset + 2 * i, 2));
  }
  return text;
}

const MAX_DEPTH = 128;

interface Parsed {
  node: RPLNode;
  next: number;
}

/**
 * 解析 `start` 处开始的**一个**对象，返回节点与下一个对象的位置。
 * `start` 指向 prolog 起点。
 */
function parseObject(nibbles: Uint8Array, start: number, depth: number): Parsed | string {
  if (depth > MAX_DEPTH) return '对象嵌套过深';
  if (start + 5 > nibbles.length) return '对象被截断';
  const prolog = pack(nibbles, start, 5);

  if (prolog === RPL_PROLOG.DOSYMB) {
    return parseAlgebraic(nibbles, start, depth);
  }
  if (prolog === RPL_PROLOG.DOMATRIX) {
    return parseMatrixContainer(nibbles, start, depth);
  }
  if (prolog === RPL_PROLOG.DOARRY) return parseArray(nibbles, start);
  if (prolog === RPL_PROLOG.DOIDNT || prolog === RPL_PROLOG.DOLAM) {
    if (start + 7 > nibbles.length) return '名称长度缺失';
    const length = pack(nibbles, start + 5, 2);
    const next = start + 7 + length * 2;
    if (next > nibbles.length) return '名称被截断';
    const name = readText(nibbles, start + 7, length);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) return '名称字符未收录';
    return { node: { kind: 'name', name }, next };
  }
  if (prolog === RPL_PROLOG.DOINT) {
    if (start + 10 > nibbles.length) return '整数长度缺失';
    const next = start + 5 + pack(nibbles, start + 5, 5);
    if (next <= start + 10 || next > nibbles.length) return '整数长度无效';
    const text = integerText(nibbles.subarray(start + 10, next));
    if (text === undefined) return '整数符号或 BCD 无效';
    return { node: { kind: 'number', text }, next };
  }
  if (prolog === RPL_PROLOG.DOREAL || prolog === RPL_PROLOG.DOCMP) {
    const next = start + (prolog === RPL_PROLOG.DOREAL ? 21 : 37);
    if (next > nibbles.length) return '实数或复数被截断';
    const text = decimalText(nibbles.subarray(start + 5, next));
    if (text === undefined) return '实数或复数 BCD 无效';
    return { node: { kind: 'number', text }, next };
  }
  if (prolog === RPL_PROLOG.DOROMP) {
    if (start + 11 > nibbles.length) return '库命令被截断';
    const library = pack(nibbles, start + 5, 3);
    const command = pack(nibbles, start + 8, 3);
    const key = `${library.toString(16)}:${command.toString(16)}`;
    const info = RPL_LIBRARY_COMMANDS[key];
    if (!info) {
      return `未收录的库命令：库 0x${library.toString(16).toUpperCase()} 命令 0x${command
        .toString(16)
        .toUpperCase()}`;
    }
    return { node: { kind: 'command', info, args: [] }, next: start + 11 };
  }
  if (
    prolog === RPL_PROLOG.DOLIST ||
    prolog === RPL_PROLOG.DOCOL ||
    prolog === RPL_PROLOG.DOEXT
  ) {
    const names: Record<number, string> = {
      [RPL_PROLOG.DOLIST]: '列表',
      [RPL_PROLOG.DOCOL]: '程序',
      [RPL_PROLOG.DOEXT]: '单位对象',
    };
    return `暂不支持 ${names[prolog]} 参与公式还原`;
  }

  const constant = RPL_ROM_CONSTANTS[prolog] ?? realConstant(prolog);
  if (constant !== undefined) {
    return { node: { kind: 'number', text: constant }, next: start + 5 };
  }
  const symbolConstant = RPL_ROM_SYMBOL_CONSTANTS[prolog];
  if (symbolConstant !== undefined) {
    return { node: { kind: 'number', text: symbolConstant }, next: start + 5 };
  }
  const info = RPL_BUILTIN_COMMANDS[prolog];
  if (!info) {
    return `未收录的命令地址 0x${prolog.toString(16).toUpperCase()}`;
  }
  return { node: { kind: 'command', info, args: [] }, next: start + 5 };
}

// Emu48 Plus DISRPL.C 的 DoArry。DOARRY 把元素类型放在头部，每格只有定长载荷。
// 先核对维数、总长度和实际剩余字节，再按行分配，避免损坏的维度触发巨大分配。
function parseArray(nibbles: Uint8Array, start: number): Parsed | string {
  if (start + 25 > nibbles.length) return '数组头被截断';
  const next = start + 5 + pack(nibbles, start + 5, 5);
  const type = pack(nibbles, start + 10, 5);
  const width = type === RPL_PROLOG.DOREAL ? 16 : type === RPL_PROLOG.DOCMP ? 32 : 0;
  const rank = pack(nibbles, start + 15, 5);
  if (!width || (rank !== 1 && rank !== 2)) return '未收录的数组类型或维数';
  let cursor = start + 20 + 5 * rank;
  if (cursor > next || next > nibbles.length) return '数组被截断';
  const height = rank === 1 ? 1 : pack(nibbles, start + 20, 5);
  const columns = pack(nibbles, cursor - 5, 5);
  if (!height || !columns || next - cursor !== height * columns * width) return '数组尺寸与长度不符';
  const rows: RPLNode[][] = [];
  for (let i = 0; i < height; i++) {
    const row: RPLNode[] = [];
    for (let j = 0; j < columns; j++) {
      const text = decimalText(nibbles.subarray(cursor, cursor + width));
      if (text === undefined) return '数组元素 BCD 无效';
      row.push({ kind: 'number', text });
      cursor += width;
    }
    rows.push(row);
  }
  return rank === 1 ? { node: { kind: 'vector', items: rows[0] }, next }
    : { node: { kind: 'matrix', rows }, next };
}

/**
 * 解析 DOMATRIX 容器：元素为标量时是向量，元素全为行容器时是矩阵。
 * 每个 DOMATRIX 以 SEMI 结束，矩阵为外层 DOMATRIX 包多行 DOMATRIX。
 */
function parseMatrixContainer(nibbles: Uint8Array, start: number, depth: number): Parsed | string {
  let cursor = start + 5;
  const children: RPLNode[] = [];
  for (;;) {
    if (cursor + 5 > nibbles.length) return '矩阵/向量对象缺少结束符 SEMI';
    if (pack(nibbles, cursor, 5) === RPL_PROLOG.SEMI) {
      cursor += 5;
      break;
    }
    const parsed = parseObject(nibbles, cursor, depth + 1);
    if (typeof parsed === 'string') return parsed;
    cursor = parsed.next;
    if (parsed.node.kind === 'command' && !parsed.node.args.length) return '不完整的矩阵元素';
    children.push(parsed.node);
  }
  if (children.length > 0 && children.every((child) => child.kind === 'vector')) {
    const rows = children.map((child) => child.kind === 'vector' ? child.items : []);
    if (rows.some(row => row.length !== rows[0].length)) return '矩阵各行长度不同';
    return { node: { kind: 'matrix', rows }, next: cursor };
  }
  if (children.some(child => child.kind === 'vector' || child.kind === 'matrix')) return '数组维度不一致';
  return { node: { kind: 'vector', items: children }, next: cursor };
}

/**
 * 解析代数对象：RPN 后缀序，逐个子对象压栈，命令按其元数弹出操作数。
 */
function parseAlgebraic(nibbles: Uint8Array, start: number, depth: number): Parsed | string {
  const stack: RPLNode[] = [];
  let cursor = start + 5;
  for (;;) {
    if (cursor + 5 > nibbles.length) return '代数对象缺少结束符 SEMI';
    if (pack(nibbles, cursor, 5) === RPL_PROLOG.SEMI) {
      if (stack.length !== 1) {
        return `表达式不完整：剩余 ${stack.length} 个未消费节点`;
      }
      return { node: stack[0], next: cursor + 5 };
    }
    const parsed = parseObject(nibbles, cursor, depth + 1);
    if (typeof parsed === 'string') return parsed;
    cursor = parsed.next;
    const node = parsed.node;
    // 嵌套 DOSYMB 已有自己的操作数，不能在外层栈再消费一次。
    if (node.kind !== 'command' || node.args.length > 0) {
      stack.push(node);
      continue;
    }
    const info = node.info;
    // 代数对象内的运算命令按固定元数消费栈顶操作数；不能吞掉下方无关节点，
    // 否则像 `A/(1+X^2)` 中 `/` 左侧的 A 会被 `+` 错误并入而报缺少操作数。
    const wanted = info.arity;
    if (stack.length < wanted) {
      return `命令 ${info.name} 需要 ${wanted} 个操作数，实际只有 ${stack.length} 个`;
    }
    const args = stack.splice(stack.length - wanted, wanted);
    stack.push({ kind: 'command', info, args });
  }
}

const BINARY_PRECEDENCE: Record<string, number> = {
  '=': 0, '≠': 0, '<': 0, '>': 0, '≤': 0, '≥': 0,
  AND: 0, OR: 0, XOR: 0,
  '+': 1, '-': 1,
  '*': 2, '/': 2,
  '^': 4,
};

// 线性公式还要展开 INV、SQ、NEG。仅比较优先级会把 X/(2*3) 错写成 X/2*3。
const PRECEDENCE: Record<string, number> = { ...BINARY_PRECEDENCE, INV: 2, NEG: 3, SQ: 4 };

function needsGrouping(parent: string, child: RPLNode, index: number, latex: boolean): boolean {
  const outer = PRECEDENCE[parent];
  if (outer === undefined) return false;
  const op = child.kind === 'command' ? child.info.name
    : child.kind === 'number' && child.text.startsWith('-') ? 'NEG' : undefined;
  if (!op || PRECEDENCE[op] === undefined) return false;
  // LaTeX 的分子、分母、指数已有独立分组，分式本身也不需要括号。
  if (latex && (parent === '/' || parent === 'INV' || op === '/' || op === 'INV'
    || (parent === '^' && index === 1))) return false;
  if (op === 'NEG' && (parent === '+' || parent === '-') && index === 1) return true;
  const inner = PRECEDENCE[op];
  if (inner !== outer) return inner < outer;
  // 同级右子树保留原分组；幂、取负和比较运算两侧都显式分组。
  return index === 1 || outer === 0 || outer >= 3 || parent === 'INV';
}

function renderFormula(node: RPLNode): string {
  if (node.kind === 'name') return node.name;
  if (node.kind === 'number') return node.text;
  if (node.kind === 'vector') {
    return `[${node.items.map(renderFormula).join(' ')}]`;
  }
  if (node.kind === 'matrix') {
    const rows = node.rows.map((row) => `[${row.map(renderFormula).join(' ')}]`);
    return `[${rows.join(' ')}]`;
  }
  const { info, args } = node;
  const rendered = args.map((arg, i) => {
    const text = renderFormula(arg);
    return needsGrouping(info.name, arg, i, false) ? `(${text})` : text;
  });
  let text: string;
  if (info.name === 'NEG' && args.length === 1) text = `-${rendered[0]}`;
  else if (info.name === 'INV' && args.length === 1) text = `1/${rendered[0]}`;
  else if (info.name === 'SQ' && args.length === 1) text = `${rendered[0]}^2`;
  else if (BINARY_PRECEDENCE[info.name] !== undefined) {
    const spaced = ['AND', 'OR', 'XOR'].includes(info.name);
    text = rendered.join(spaced ? ` ${info.name} ` : info.name);
  } else text = `${info.name}(${rendered.join(',')})`;
  return text;
}

function renderLatex(node: RPLNode): string {
  if (node.kind === 'name') return node.name;
  if (node.kind === 'number') return node.text === 'π' ? '\\pi' : node.text;
  const backslash = String.fromCharCode(92);
  if (node.kind === 'vector') {
    return `${backslash}begin{bmatrix}${node.items.map(renderLatex).join(' & ')}${backslash}end{bmatrix}`;
  }
  if (node.kind === 'matrix') {
    const rows = node.rows.map((row) => row.map(renderLatex).join(' & '));
    return `${backslash}begin{bmatrix}${rows.join(` ${backslash}${backslash} `)}${backslash}end{bmatrix}`;
  }
  const { info, args } = node;
  const rendered = args.map((arg, i) => {
    const text = renderLatex(arg);
    return needsGrouping(info.name, arg, i, true) ? `\\left(${text}\\right)` : text;
  });
  if (info.latex && args.length === 1) {
    return info.latex.replace('#', rendered[0]);
  }
  switch (info.name) {
    case 'NEG':
      return `-${rendered[0]}`;
    case 'INV':
      return `\\frac{1}{${rendered[0]}}`;
    case 'SQ':
      return `${rendered[0]}^{2}`;
    case '/':
      return `\\frac{${rendered[0]}}{${rendered[1]}}`;
    case '^':
      return `${rendered[0]}^{${rendered[1]}}`;
    case '∫':
      return `\\int_{${rendered[0]}}^{${rendered[1]}} ${rendered[2]} \\, d${rendered[3]}`;
    case 'Σ':
      return `\\sum_{${rendered[1]}=${rendered[2]}}^{${rendered[3]}} ${rendered[0]}`;
    case '∂':
      return `\\frac{\\partial ${rendered[1]}}{\\partial ${rendered[0]}}`;
    case '*':
      return rendered.join(' \\cdot ');
    default:
      if (BINARY_PRECEDENCE[info.name] !== undefined) {
        const spaced = ['AND', 'OR', 'XOR'].includes(info.name) ? ` \\${info.name.toLowerCase()} ` : ` ${info.name} `;
        return rendered.join(spaced);
      }
      return `\\operatorname{${info.name}}\\left(${rendered.join(', ')}\\right)`;
  }
}

// 扁平的后缀流也能形成很深的命令树。渲染前独立限制树深度，避免损坏对象耗尽调用栈。
function renderable(node: RPLNode, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  const check = (child: RPLNode) => renderable(child, depth + 1);
  if (node.kind === 'command') return node.args.length === node.info.arity && node.args.every(check);
  if (node.kind === 'vector') return node.items.every(check);
  if (node.kind === 'matrix') return node.rows.every(row => row.every(check));
  return true;
}

type ParsedValue = { object: DecodedRPLObject; next: number };

function parseValue(nibbles: Uint8Array, start: number, depth: number): ParsedValue | undefined {
  if (depth > MAX_DEPTH || start + 5 > nibbles.length) return undefined;
  const prolog = pack(nibbles, start, 5);
  if (prolog === RPL_PROLOG.DOLIST) {
    const items: string[] = [];
    let cursor = start + 5;
    while (cursor + 5 <= nibbles.length) {
      if (pack(nibbles, cursor, 5) === RPL_PROLOG.SEMI) {
        return { object: { type: 'list', value: '{' + items.join(' ') + '}' }, next: cursor + 5 };
      }
      const item = parseValue(nibbles, cursor, depth + 1);
      if (!item) return undefined;
      items.push(item.object.value);
      cursor = item.next;
    }
    return undefined;
  }
  if (prolog === RPL_PROLOG.DOCSTR) {
    if (start + 10 > nibbles.length) return undefined;
    const length = pack(nibbles, start + 5, 5) - 5;
    const next = start + 10 + length;
    if (length < 0 || length % 2 || next > nibbles.length) return undefined;
    const text = readText(nibbles, start + 10, length / 2);
    // HP 的高位字符不能按 Latin-1 猜测。只转换已核实的可打印 ASCII 和常见控制字符。
    if (/[^\x20-\x7e\t\r\n]/.test(text)) return undefined;
    return { object: { type: 'string', value: JSON.stringify(text) }, next };
  }

  const parsed = parseObject(nibbles, start, depth);
  if (typeof parsed === 'string' || !renderable(parsed.node)) return undefined;
  const { node, next } = parsed;
  let type: DecodedRPLObject['type'];
  if (prolog === RPL_PROLOG.DOSYMB) type = 'algebraic';
  else if (node.kind === 'vector' || node.kind === 'matrix' || node.kind === 'name') type = node.kind;
  else if (prolog === RPL_PROLOG.DOINT || RPL_ROM_CONSTANTS[prolog] !== undefined) type = 'integer';
  else if (prolog === RPL_PROLOG.DOREAL || realConstant(prolog) !== undefined) type = 'real';
  else if (prolog === RPL_PROLOG.DOCMP) type = 'complex';
  else return undefined;

  const formula = renderFormula(node);
  const value = type === 'name' || type === 'algebraic' ? "'" + formula + "'" : formula;
  return { object: { type, value }, next };
}

/** 只从完整的原始栈对象取值，不借用 LCD 文字、请求参数或宿主的旧投影。 */
export function decodeStackObject(nibblesBase64: string): DecodedRPLObject | undefined {
  const nibbles = readNibbles(nibblesBase64);
  if (!nibbles || nibbles.some(byte => byte > 15)) return undefined;
  const parsed = parseValue(nibbles, 0, 0);
  if (!parsed) return undefined;
  if (parsed.next === nibbles.length) return parsed.object;
  // Emu48 RPL_SkipOb 在独立 DOIDNT 后还会读下一对象。HP 50g 2.15 实测名称
  // 带 0x38A14，其他尾随数据一概拒绝，尤其不能吞掉相邻栈对象。
  if (pack(nibbles, 0, 5) === RPL_PROLOG.DOIDNT && parsed.next + 5 === nibbles.length &&
      pack(nibbles, parsed.next, 5) === 0x38a14) return parsed.object;
  return undefined;
}

/** 保留原有公式接口，仅对代数对象和数组生成公式、LaTeX 或明确的解码错误。 */
export function decodeRPLObject(nibbles: Uint8Array): RPLDecodeResult {
  if (nibbles.length < 5) return { objectType: 'unsupported' };
  const prolog = pack(nibbles, 0, 5);
  if (prolog !== RPL_PROLOG.DOSYMB && prolog !== RPL_PROLOG.DOMATRIX && prolog !== RPL_PROLOG.DOARRY) {
    return { objectType: 'unsupported' };
  }
  const objectType = prolog === RPL_PROLOG.DOSYMB ? 'algebraic' : 'matrix';
  if (nibbles.some(byte => byte > 15)) return { objectType, error: '无效 nibble' };
  const parsed = parseObject(nibbles, 0, 0);
  if (typeof parsed === 'string') return { objectType, error: parsed };
  if (parsed.next !== nibbles.length) return { objectType, error: '对象含多余数据' };
  if (!renderable(parsed.node)) return { objectType, error: '对象过深或缺少操作数' };
  return {
    objectType: objectType === 'matrix' && parsed.node.kind === 'vector' ? 'vector' : objectType,
    formula: renderFormula(parsed.node),
    latex: renderLatex(parsed.node),
  };
}

/** 便捷入口：直接解 `read_stack` 返回的 `nibblesBase64`。 */
export function decodeStackNibbles(base64: string): RPLDecodeResult {
  const nibbles = readNibbles(base64);
  return nibbles ? decodeRPLObject(nibbles) : { objectType: 'unsupported' };
}
