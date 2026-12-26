import { SequenceProblem } from './diagnostic.js';
import { numberKeys } from '../number-entry.js';
import { matrixEntryRows } from '../matrix.js';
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

// HP 50g User's Guide, PDF page 61. Use integer arithmetic only for the
// exponent and preserve every mantissa digit.
// Exact integers avoid the real-number precision limit. Both complex components always use real storage.
function digits(text: string, real = false): string[] {
  const [mantissa, exponent] = text.split(/[Ee]/);
  const keys = numberKeys(mantissa).slice(0, -1);
  if (!real && exponent === undefined && !mantissa.includes('.')) return keys;

  const [whole, fraction = ''] = mantissa.replace(/^[+−-]/, '').split('.');
  const value = whole + fraction;
  const first = value.search(/[1-9]/);
  if (first >= 0 && value.slice(first).replace(/0+$/, '').length > 12) {
    throw new SequenceProblem('precision');
  }
  if (exponent !== undefined) keys.push('exponent', ...numberKeys(exponent).slice(0, -1));
  const power = BigInt((exponent ?? '0').replace('−', '-')) + BigInt(first < 0 ? 0 : whole.length - first - 1);
  if (power < -499n || power > 499n) throw new SequenceProblem('exponent');
  return keys;
}

function scalar(text: string, nested: boolean): string[] {
  if (!text.startsWith('(')) return digits(text);
  const [re, im] = text.slice(1, -1).split(',');
  // The ROM inserts paired parentheses. Exit them in a container so the next
  // element cannot enter the imaginary part.
  return ['leftShift', 'subtract', ...digits(re.trim(), true), 'rightShift', 'space',
    ...digits(im.trim(), true), ...(nested ? ['right'] : [])];
}

const operations = new Map([
  ['+', ['add']], ['-', ['subtract']], ['−', ['subtract']], ['*', ['multiply']], ['×', ['multiply']],
  ['/', ['divide']], ['÷', ['divide']], ['^', ['power']], ['=', ['rightShift', 'negate']],
  ['<', ['rightShift', 'variable']], ['>', ['rightShift', 'reciprocal']],
  ['(', ['leftShift', 'subtract']], [')', ['right']],
]);

// Accept only built-in unary functions that can be typed inside quotes and
// insert paired parentheses automatically.
const functions = new Map([
  ['SIN', ['sine']], ['COS', ['cosine']], ['TAN', ['tangent']], ['SQRT', ['squareRoot']],
  ['ASIN', ['leftShift', 'sine']], ['ACOS', ['leftShift', 'cosine']], ['ATAN', ['leftShift', 'tangent']],
  ['LN', ['rightShift', 'power']], ['LOG', ['rightShift', 'exponent']], ['ABS', ['leftShift', 'divide']],
]);

function nameKeys(name: string): string[] {
  // Exclude ROM commands and avoid guessing variable case. Use the letter
  // key for X to avoid depending on CAS VX.
  if (!/^[A-Za-z]\d*$/.test(name) || name === 'e' || name === 'i') {
    throw new SequenceProblem('variable');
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
      if (!fn) throw new SequenceProblem('functionPath');
      keys.push(...fn);
      expression = true;
      i++;
    } else if (operations.has(token)) {
      // The ROM reduces '+X' to the name X, so later steps cannot assume an algebraic object.
      const previous = tokens[i - 1];
      if (token === '+' && (!previous || (operations.has(previous) && previous !== ')'))) {
        throw new SequenceProblem('unaryPlus');
      }
      keys.push(...operations.get(token)!);
      if (token !== '(' && token !== ')') expression = true;
    } else {
      keys.push(...nameKeys(token));
      names.add(token);
    }
  }
  // Quoting a number alone cannot guarantee an algebraic type for later steps.
  if (!isName && !expression) throw new SequenceProblem('redundantExpression');
  return { keys: [...keys, 'enter'], names: [...names] };
}

export function encodeObject(text: string): EncodedObject {
  const literal = parseLiteral(text);
  if (!literal) throw new SequenceProblem('literal');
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
