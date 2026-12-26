import { SequenceProblem } from './diagnostic.js';
import type { EncodedObject } from './object.js';

export interface ValueFacts {
  // A scalar's exact integer, real, or complex type may still depend on actual readback.
  kind: EncodedObject['kind'] | 'scalar' | 'unknown';
  shape?: number[];
  elements?: string[];
  names?: string[];
}

export interface MathState {
  angle: string;
  cas?: { numeric: boolean; unbound: readonly string[]; variable: string };
}

export function checkSize(value: ValueFacts, maxElements: number) {
  if (!value.shape) return;
  const count = value.shape.reduce((n, width) => n * width, 1);
  if (!Number.isSafeInteger(count) || count > maxElements) throw new SequenceProblem('elements');
}

const scalar = (x: ValueFacts) => ['scalar', 'integer', 'real', 'complex'].includes(x.kind);
const array = (x: ValueFacts) => x.kind === 'matrix' || x.kind === 'vector';
const sameShape = (a: ValueFacts, b: ValueFacts) =>
  a.kind === b.kind && a.shape && b.shape && a.shape.every((n, i) => n === b.shape![i]);
const invalid = () => { throw new SequenceProblem('incompatible'); };

export function requiresCAS(command: string) {
  return ['GCD', 'LCM', 'IDIV2', 'DERIV', 'DERVX'].includes(command);
}

// Infer only types and shapes needed by later steps. Never substitute inference
// for ROM calculation or any level's readback.
export function computeFacts(command: string, operands: ValueFacts[], state: MathState): ValueFacts[] {
  const [a, b] = operands;
  const numeric: ValueFacts = { kind: 'scalar' };
  const integer: ValueFacts = { kind: 'integer' };
  if (command === 'RAND') return [{ kind: 'real' }];
  if (command === 'RANM') {
    if (a.kind === 'matrix') return [{ kind: 'matrix', shape: a.shape }];
    // Allocate a matrix only from a fully traceable dimension list. Never
    // guess dimensions from an unknown result.
    if (a.kind !== 'list' || a.elements?.length !== 2 ||
      !a.elements.every(n => /^\+?\d+$/.test(n) && Number.isSafeInteger(Number(n)) && Number(n) > 0)) return invalid();
    return [{ kind: 'matrix', shape: a.elements.map(Number) }];
  }
  if (requiresCAS(command)) {
    const cas = state.cas;
    if (cas?.numeric !== false) return invalid();
    if (command === 'DERIV' || command === 'DERVX') {
      const variable = command === 'DERVX' ? cas.variable : b.kind === 'name' && b.names?.[0];
      if (!variable || a.kind !== 'algebraic' || !a.names ||
          ![...a.names, variable].every(name => cas.unbound.includes(name))) return invalid();
      return [{ kind: 'algebraic', names: a.names }];
    }
    if (!operands.every(x => x.kind === 'integer')) return invalid();
    if (command !== 'IDIV2') return [integer];
    if (state.angle !== 'RAD') return invalid();
    return [integer, integer];
  }
  if (['DET', 'TRACE', 'RANK', 'TRAN', 'TRN'].includes(command)) {
    // TRN/TRAN on names can overwrite variables. Even permission to use the
    // stack object cannot authorize that overload.
    if (a.kind !== 'matrix' || !a.shape) return invalid();
    const [rows, cols] = a.shape;
    if (command === 'TRAN' || command === 'TRN') return [{ kind: 'matrix', shape: [cols, rows] }];
    if (command === 'RANK') return [integer];
    if (rows !== cols) return invalid();
    return [numeric];
  }
  if (command === 'DOT' || command === 'CROSS') {
    if (a.kind !== 'vector' || !sameShape(a, b)) return invalid();
    if (command === 'DOT') return [numeric];
    if (a.shape![0] !== 3) return invalid();
    return [{ kind: 'vector', shape: [3] }];
  }
  if (command === 'ADD') {
    const list = a.kind === 'list' ? a : b;
    const other = list === a ? b : a;
    if (list.kind !== 'list' || (!scalar(other) && !sameShape(list, other))) return invalid();
    return [{ kind: 'list', shape: list.shape }];
  }
  if (command === '+' && a.kind === 'list' && b.kind === 'list') {
    return [{ kind: 'list', shape: [a.shape![0] + b.shape![0]] }];
  }
  if (operands.some(array)) {
    if (command === '*' && a.kind === 'matrix' && array(b)) {
      if (a.shape![1] !== b.shape![0]) return invalid();
      return [{ kind: b.kind, shape: [a.shape![0], ...b.shape!.slice(1)] }];
    }
    const value = array(a) ? a : b;
    if ((command === 'SQ' || command === 'INV') && a.kind === 'matrix' && a.shape![0] === a.shape![1] ||
        (command === '+' || command === '-') && sameShape(a, b) ||
        command === 'NEG' || command === '*' && (scalar(a) || scalar(b))) {
      return [{ kind: value.kind, shape: value.shape }];
    }
    return invalid();
  }
  if (!operands.every(scalar)) return invalid();
  if (['+', '-', '*', 'NEG', 'SQ'].includes(command) && operands.every(x => x.kind === 'integer')) return [integer];
  return [numeric];
}
