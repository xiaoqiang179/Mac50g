/**
 * Decode HP 50g RPL nibbles to stack text, with optional LaTeX for formulas and arrays.
 *
 * See docs/reference/HP50G_RPL_COMMAND_TABLE.md for structures and addresses checked against
 * ROM 2.15 (SHA-256 b01c13e2…f1ca) and verified on the calculator. Return an explicit error for
 * unknown structures or addresses to avoid generating an incorrect formula.
 */

import { decimalText, integerText, realConstant } from './rpl-number.js';

/** nibbles[0] is least significant, matching hpemu48_rpl_pack_nibbles in the core. */
function pack(nibbles: ArrayLike<number>, offset: number, count: number): number {
  let value = 0;
  for (let i = 0; i < count; i += 1) {
    value += nibbles[offset + i] * 2 ** (4 * i);
  }
  return value;
}

/** RPL prologs from Emu48 Plus RPL.C, checked against actual stack objects. */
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
 * Algebraic objects reference small integer constants by bare ROM addresses. Never treat those
 * addresses as commands.
 * The table comes from `'X^N'` for N=0..9. For N=1..9 the address is `0x273B6 + (N-1)*12`.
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
  // Negative integers precede zero at intervals of 12. Bank 1 objects
  // were checked for DOINT and sign nibble 9.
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
 * Algebraic objects reference symbolic ROM constants by bare addresses outside the command
 * entry table.
 * The ROM returned `-(7·π−22)/7` for `∫(0,1,X^4*(1-X)^4/(1+X^2),'X')`. In the algebraic stream,
 * 0x39AC7 corresponds to π on the display.
 */
export const RPL_ROM_SYMBOL_CONSTANTS: Readonly<Record<number, string>> = {
  0x39ac7: 'π',
};

export interface RPLCommandInfo {
  /** Command name for formula display. */
  name: string;
  /** Arity from offset 5 in the symbol metadata. */
  arity: number;
  /** Unary function format with `#` as the operand placeholder. */
  latex?: string;
}

/** Map Saturn ROM addresses to built-ins using symbol metadata starting at physical nibble 0x17DC3A. */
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
 * `DOROMP` stores library and command IDs outside the command entry table.
 * Use `library:command` keys with both three-nibble fields in lowercase hexadecimal without
 * leading zeros.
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
  /** Object category. `unsupported` covers non-algebraic objects and types without decoders. */
  objectType: 'algebraic' | 'matrix' | 'vector' | 'unsupported';
  /** Linear formula such as `SIN(X)+2`. */
  formula?: string;
  /** LaTeX representation. */
  latex?: string;
  /** Failure reason when formula and latex are absent. */
  error?: string;
}

/** Restore the Base64 nibbles returned by `read_stack` as one nibble per byte. */
export function nibblesFromBase64(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

export interface DecodedRPLObject {
  type: 'integer' | 'real' | 'complex' | 'name' | 'algebraic' | 'list' | 'vector' | 'matrix' | 'string';
  value: string;
}

// Buffer.from(base64) ignores invalid characters and may accept truncated
// data. Require the device's standard padding.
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
 * Parse one object at `start` and return its node and the next offset. `start` points to the
 * prolog.
 */
function parseObject(nibbles: Uint8Array, start: number, depth: number): Parsed | string {
  if (depth > MAX_DEPTH) return 'RPL object nesting is too deep';
  if (start + 5 > nibbles.length) return 'Truncated RPL object';
  const prolog = pack(nibbles, start, 5);

  if (prolog === RPL_PROLOG.DOSYMB) {
    return parseAlgebraic(nibbles, start, depth);
  }
  if (prolog === RPL_PROLOG.DOMATRIX) {
    return parseMatrixContainer(nibbles, start, depth);
  }
  if (prolog === RPL_PROLOG.DOARRY) return parseArray(nibbles, start);
  if (prolog === RPL_PROLOG.DOIDNT || prolog === RPL_PROLOG.DOLAM) {
    if (start + 7 > nibbles.length) return 'Missing name length';
    const length = pack(nibbles, start + 5, 2);
    const next = start + 7 + length * 2;
    if (next > nibbles.length) return 'Truncated name';
    const name = readText(nibbles, start + 7, length);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) return 'Unsupported characters in name';
    return { node: { kind: 'name', name }, next };
  }
  if (prolog === RPL_PROLOG.DOINT) {
    if (start + 10 > nibbles.length) return 'Missing integer length';
    const next = start + 5 + pack(nibbles, start + 5, 5);
    if (next <= start + 10 || next > nibbles.length) return 'Invalid integer length';
    const text = integerText(nibbles.subarray(start + 10, next));
    if (text === undefined) return 'Invalid integer sign or BCD digits';
    return { node: { kind: 'number', text }, next };
  }
  if (prolog === RPL_PROLOG.DOREAL || prolog === RPL_PROLOG.DOCMP) {
    const next = start + (prolog === RPL_PROLOG.DOREAL ? 21 : 37);
    if (next > nibbles.length) return 'Truncated real or complex number';
    const text = decimalText(nibbles.subarray(start + 5, next));
    if (text === undefined) return 'Invalid BCD data in real or complex number';
    return { node: { kind: 'number', text }, next };
  }
  if (prolog === RPL_PROLOG.DOROMP) {
    if (start + 11 > nibbles.length) return 'Truncated library command';
    const library = pack(nibbles, start + 5, 3);
    const command = pack(nibbles, start + 8, 3);
    const key = `${library.toString(16)}:${command.toString(16)}`;
    const info = RPL_LIBRARY_COMMANDS[key];
    if (!info) {
      return `Library 0x${library.toString(16).toUpperCase()} has no known command 0x${command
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
      [RPL_PROLOG.DOLIST]: 'lists',
      [RPL_PROLOG.DOCOL]: 'programs',
      [RPL_PROLOG.DOEXT]: 'unit objects',
    };
    return `Cannot reconstruct formulas containing ${names[prolog]}`;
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
    return `Unknown command address 0x${prolog.toString(16).toUpperCase()}`;
  }
  return { node: { kind: 'command', info, args: [] }, next: start + 5 };
}

// As in DoArry in Emu48 Plus DISRPL.C, DOARRY stores the type in the
// header and a fixed-size payload per cell.
// Check dimensions, total length, and remaining bytes before allocating
// rows to bound allocations on corrupt input.
function parseArray(nibbles: Uint8Array, start: number): Parsed | string {
  if (start + 25 > nibbles.length) return 'Truncated array header';
  const next = start + 5 + pack(nibbles, start + 5, 5);
  const type = pack(nibbles, start + 10, 5);
  const width = type === RPL_PROLOG.DOREAL ? 16 : type === RPL_PROLOG.DOCMP ? 32 : 0;
  const rank = pack(nibbles, start + 15, 5);
  if (!width || (rank !== 1 && rank !== 2)) return 'Unsupported array element type or rank';
  let cursor = start + 20 + 5 * rank;
  if (cursor > next || next > nibbles.length) return 'Truncated array';
  const height = rank === 1 ? 1 : pack(nibbles, start + 20, 5);
  const columns = pack(nibbles, cursor - 5, 5);
  if (!height || !columns || next - cursor !== height * columns * width) return 'Array dimensions do not match its length';
  const rows: RPLNode[][] = [];
  for (let i = 0; i < height; i++) {
    const row: RPLNode[] = [];
    for (let j = 0; j < columns; j++) {
      const text = decimalText(nibbles.subarray(cursor, cursor + width));
      if (text === undefined) return 'Invalid BCD data in array element';
      row.push({ kind: 'number', text });
      cursor += width;
    }
    rows.push(row);
  }
  return rank === 1 ? { node: { kind: 'vector', items: rows[0] }, next }
    : { node: { kind: 'matrix', rows }, next };
}

/**
 * A DOMATRIX of scalars is a vector. A matrix is an outer DOMATRIX containing only DOMATRIX
 * rows. Every container ends in SEMI.
 */
function parseMatrixContainer(nibbles: Uint8Array, start: number, depth: number): Parsed | string {
  let cursor = start + 5;
  const children: RPLNode[] = [];
  for (;;) {
    if (cursor + 5 > nibbles.length) return 'Missing SEMI terminator in matrix or vector';
    if (pack(nibbles, cursor, 5) === RPL_PROLOG.SEMI) {
      cursor += 5;
      break;
    }
    const parsed = parseObject(nibbles, cursor, depth + 1);
    if (typeof parsed === 'string') return parsed;
    cursor = parsed.next;
    if (parsed.node.kind === 'command' && !parsed.node.args.length) return 'Incomplete matrix element';
    children.push(parsed.node);
  }
  if (children.length > 0 && children.every((child) => child.kind === 'vector')) {
    const rows = children.map((child) => child.kind === 'vector' ? child.items : []);
    if (rows.some(row => row.length !== rows[0].length)) return 'Matrix rows have different lengths';
    return { node: { kind: 'matrix', rows }, next: cursor };
  }
  if (children.some(child => child.kind === 'vector' || child.kind === 'matrix')) return 'Inconsistent array dimensions';
  return { node: { kind: 'vector', items: children }, next: cursor };
}

/**
 * Decode algebraic objects in postfix RPN order. Push each child and pop operands according to
 * each command's arity.
 */
function parseAlgebraic(nibbles: Uint8Array, start: number, depth: number): Parsed | string {
  const stack: RPLNode[] = [];
  let cursor = start + 5;
  for (;;) {
    if (cursor + 5 > nibbles.length) return 'Missing SEMI terminator in algebraic object';
    if (pack(nibbles, cursor, 5) === RPL_PROLOG.SEMI) {
      if (stack.length !== 1) {
        return `Incomplete expression with ${stack.length} unconsumed nodes`;
      }
      return { node: stack[0], next: cursor + 5 };
    }
    const parsed = parseObject(nibbles, cursor, depth + 1);
    if (typeof parsed === 'string') return parsed;
    cursor = parsed.next;
    const node = parsed.node;
    // Nested DOSYMB already owns its operands. Never consume them again from the outer stack.
    if (node.kind !== 'command' || node.args.length > 0) {
      stack.push(node);
      continue;
    }
    const info = node.info;
    // Pop exactly the command's arity to leave unrelated nodes intact.
    // In `A/(1+X^2)`, consuming A with `+` would leave `/` without its left operand.
    const wanted = info.arity;
    if (stack.length < wanted) {
      return `Wrong operand count for ${info.name} (expected ${wanted}, found ${stack.length})`;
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

// Linear output expands INV, SQ, and NEG. Precedence alone would turn X/(2*3) into X/2*3.
const PRECEDENCE: Record<string, number> = { ...BINARY_PRECEDENCE, INV: 2, NEG: 3, SQ: 4 };

function needsGrouping(parent: string, child: RPLNode, index: number, latex: boolean): boolean {
  const outer = PRECEDENCE[parent];
  if (outer === undefined) return false;
  const op = child.kind === 'command' ? child.info.name
    : child.kind === 'number' && child.text.startsWith('-') ? 'NEG' : undefined;
  if (!op || PRECEDENCE[op] === undefined) return false;
  // LaTeX already groups numerators, denominators, and exponents. The fraction itself needs no parentheses.
  if (latex && (parent === '/' || parent === 'INV' || op === '/' || op === 'INV'
    || (parent === '^' && index === 1))) return false;
  if (op === 'NEG' && (parent === '+' || parent === '-') && index === 1) return true;
  const inner = PRECEDENCE[op];
  if (inner !== outer) return inner < outer;
  // Preserve right subtrees at equal precedence. Group both sides of
  // powers, negation, and comparisons explicitly.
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

// Even flat postfix data can form a deep command tree. Bound tree depth
// before rendering to prevent stack exhaustion.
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
    // Decode only verified printable ASCII and common controls. Never
    // assume high HP character codes use Latin-1.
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

/**
 * Read only complete raw stack objects. Ignore LCD text, request arguments, and previously
 * decoded host values.
 */
export function decodeStackObject(nibblesBase64: string): DecodedRPLObject | undefined {
  const nibbles = readNibbles(nibblesBase64);
  if (!nibbles || nibbles.some(byte => byte > 15)) return undefined;
  const parsed = parseValue(nibbles, 0, 0);
  if (!parsed) return undefined;
  if (parsed.next === nibbles.length) return parsed.object;
  // Emu48 RPL_SkipOb reads another object after a standalone DOIDNT. HP 50g 2.15 names had a trailing
  // 0x38A14. Reject all other trailing data to avoid consuming an adjacent stack object.
  if (pack(nibbles, 0, 5) === RPL_PROLOG.DOIDNT && parsed.next + 5 === nibbles.length &&
      pack(nibbles, parsed.next, 5) === 0x38a14) return parsed.object;
  return undefined;
}

/**
 * Keep the existing formula API. Return formulas, LaTeX, or explicit decoding errors only for
 * algebraic objects and arrays.
 */
export function decodeRPLObject(nibbles: Uint8Array): RPLDecodeResult {
  if (nibbles.length < 5) return { objectType: 'unsupported' };
  const prolog = pack(nibbles, 0, 5);
  if (prolog !== RPL_PROLOG.DOSYMB && prolog !== RPL_PROLOG.DOMATRIX && prolog !== RPL_PROLOG.DOARRY) {
    return { objectType: 'unsupported' };
  }
  const objectType = prolog === RPL_PROLOG.DOSYMB ? 'algebraic' : 'matrix';
  if (nibbles.some(byte => byte > 15)) return { objectType, error: 'Invalid nibble' };
  const parsed = parseObject(nibbles, 0, 0);
  if (typeof parsed === 'string') return { objectType, error: parsed };
  if (parsed.next !== nibbles.length) return { objectType, error: 'Trailing data after RPL object' };
  if (!renderable(parsed.node)) return { objectType, error: 'RPL object is too deep or missing operands' };
  return {
    objectType: objectType === 'matrix' && parsed.node.kind === 'vector' ? 'vector' : objectType,
    formula: renderFormula(parsed.node),
    latex: renderLatex(parsed.node),
  };
}

/** Decode `nibblesBase64` directly from a `read_stack` result. */
export function decodeStackNibbles(base64: string): RPLDecodeResult {
  const nibbles = readNibbles(base64);
  return nibbles ? decodeRPLObject(nibbles) : { objectType: 'unsupported' };
}
