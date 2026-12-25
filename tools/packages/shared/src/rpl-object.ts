/**
 * HP 50g RPL 代数对象解码：nibbles → 表达式树 → 线性公式 / LaTeX。
 *
 * 结构与地址表来源见 docs/reference/HP50G_RPL_COMMAND_TABLE.md（真实 ROM 2.15，
 * SHA-256 b01c13e2…f1ca，经真实计算器实验验证）。只做确定性解码：
 * 遇到未收录的地址或结构时返回明确的 error，不猜测、不产出可能错误的公式。
 */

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

/** 单个子对象在 `offset` 处的 nibble 长度；无法确定时返回 undefined。 */
function subObjectLength(nibbles: Uint8Array, offset: number): number | undefined {
  if (offset + 5 > nibbles.length) return undefined;
  const prolog = pack(nibbles, offset, 5);
  switch (prolog) {
    case RPL_PROLOG.DOBINT:
      return 10;
    case RPL_PROLOG.DOREAL:
      return 21;
    case RPL_PROLOG.DOCMP:
      return 37;
    case RPL_PROLOG.DOROMP:
      return 11;
    case RPL_PROLOG.DOIDNT:
    case RPL_PROLOG.DOLAM:
      return 7 + pack(nibbles, offset + 5, 2) * 2;
    case RPL_PROLOG.SEMI:
      return 5;
    case RPL_PROLOG.DOINT:
      return 5 + pack(nibbles, offset + 5, 5);
    default:
      // 未知 prolog 一律 5 nibble（内建命令地址或 ROM 常量地址）。
      return 5;
  }
}

function readName(nibbles: Uint8Array, offset: number, length: number): string {
  let text = '';
  for (let i = 0; i < length; i += 1) {
    text += String.fromCharCode(pack(nibbles, offset + 2 * i, 2));
  }
  return text;
}

/** 数值对象 → 十进制文本；未支持的数值类型返回 undefined。 */
function readNumber(nibbles: Uint8Array, offset: number, prolog: number): string | undefined {
  if (prolog === RPL_PROLOG.DOINT) {
    // 精度整数：5 nibble 长度字段（含自身）后接 BCD 载荷，
    // 载荷为「低位在前」的数字，末位是符号 nibble（0 = 正）。
    // 实测：12 → [2,1,0]、345 → [5,4,3,0]、1000 → [0,0,0,1,0]。
    const bodyLength = pack(nibbles, offset + 5, 5);
    const payloadLength = bodyLength - 5;
    if (payloadLength <= 0) return '0';
    const digits: number[] = [];
    for (let i = 0; i < payloadLength - 1; i += 1) {
      digits.push(nibbles[offset + 10 + i]);
    }
    const sign = nibbles[offset + 10 + payloadLength - 1];
    const text = digits.reverse().join('');
    return sign === 0 ? text : `-${text}`;
  }
  // 系统二进制/实数/复数尚无实测位序证据，明确返回未支持而不是猜测。
  return undefined;
}

interface Parsed {
  node: RPLNode;
  next: number;
}

/**
 * 解析 `start` 处开始的**一个**对象，返回节点与下一个对象的位置。
 * `start` 指向 prolog 起点。
 */
function parseObject(nibbles: Uint8Array, start: number): Parsed | string {
  if (start + 5 > nibbles.length) return '对象被截断';
  const prolog = pack(nibbles, start, 5);

  if (prolog === RPL_PROLOG.DOSYMB) {
    return parseAlgebraic(nibbles, start);
  }
  if (prolog === RPL_PROLOG.DOMATRIX) {
    return parseMatrixContainer(nibbles, start);
  }
  if (prolog === RPL_PROLOG.DOIDNT || prolog === RPL_PROLOG.DOLAM) {
    const length = pack(nibbles, start + 5, 2);
    const name = readName(nibbles, start + 7, length);
    return { node: { kind: 'name', name }, next: start + 7 + length * 2 };
  }
  if (
    prolog === RPL_PROLOG.DOINT ||
    prolog === RPL_PROLOG.DOBINT ||
    prolog === RPL_PROLOG.DOREAL ||
    prolog === RPL_PROLOG.DOCMP
  ) {
    const length = subObjectLength(nibbles, start);
    if (length === undefined) return '数值对象长度无法确定';
    const text = readNumber(nibbles, start, prolog);
    if (text === undefined) {
      return `暂不支持该数值对象（prolog 0x${prolog.toString(16).toUpperCase()}）`;
    }
    return { node: { kind: 'number', text }, next: start + length };
  }
  if (prolog === RPL_PROLOG.DOROMP) {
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

  const constant = RPL_ROM_CONSTANTS[prolog];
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

/**
 * 解析 DOMATRIX 容器：元素为标量时是向量，元素全为行容器时是矩阵。
 * 每个 DOMATRIX 以 SEMI 结束，矩阵为外层 DOMATRIX 包多行 DOMATRIX。
 */
function parseMatrixContainer(nibbles: Uint8Array, start: number): Parsed | string {
  let cursor = start + 5;
  const children: RPLNode[] = [];
  for (;;) {
    if (cursor + 5 > nibbles.length) return '矩阵/向量对象缺少结束符 SEMI';
    if (pack(nibbles, cursor, 5) === RPL_PROLOG.SEMI) {
      cursor += 5;
      break;
    }
    const parsed = parseObject(nibbles, cursor);
    if (typeof parsed === 'string') return parsed;
    cursor = parsed.next;
    children.push(parsed.node);
  }
  if (children.length > 0 && children.every((child) => child.kind === 'vector')) {
    const rows = children.map((child) => child.kind === 'vector' ? child.items : []);
    return { node: { kind: 'matrix', rows }, next: cursor };
  }
  return { node: { kind: 'vector', items: children }, next: cursor };
}

/**
 * 解析代数对象：RPN 后缀序，逐个子对象压栈，命令按其元数弹出操作数。
 */
function parseAlgebraic(nibbles: Uint8Array, start: number): Parsed | string {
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
    const parsed = parseObject(nibbles, cursor);
    if (typeof parsed === 'string') return parsed;
    cursor = parsed.next;
    const node = parsed.node;
    if (node.kind !== 'command') {
      stack.push(node);
      continue;
    }
    const info = node.info;
    if (info.arity === 0) {
      // 库命令只在此处补操作数；内建命令的元数来自入口表。
      stack.push(node);
      continue;
    }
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

/** 解码一个代数对象的 nibbles；不是代数对象时返回 `unsupported`。 */
export function decodeRPLObject(nibbles: Uint8Array): RPLDecodeResult {
  if (nibbles.length < 5) return { objectType: 'unsupported' };
  const prolog = pack(nibbles, 0, 5);
  if (prolog === RPL_PROLOG.DOSYMB) {
    const parsed = parseAlgebraic(nibbles, 0);
    if (typeof parsed === 'string') return { objectType: 'algebraic', error: parsed };
    return {
      objectType: 'algebraic',
      formula: renderFormula(parsed.node),
      latex: renderLatex(parsed.node),
    };
  }
  if (prolog === RPL_PROLOG.DOMATRIX) {
    const parsed = parseMatrixContainer(nibbles, 0);
    if (typeof parsed === 'string') return { objectType: 'matrix', error: parsed };
    if (parsed.node.kind === 'vector' || parsed.node.kind === 'matrix') {
      return {
        objectType: parsed.node.kind,
        formula: renderFormula(parsed.node),
        latex: renderLatex(parsed.node),
      };
    }
  }
  return { objectType: 'unsupported' };
}

/** 便捷入口：直接解 `read_stack` 返回的 `nibblesBase64`。 */
export function decodeStackNibbles(base64: string): RPLDecodeResult {
  return decodeRPLObject(nibblesFromBase64(base64));
}
