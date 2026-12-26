import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSize, computeFacts } from '../src/sequence/effects.js';
import { encodeObject } from '../src/sequence/object.js';

const state = { angle: 'RAD', cas: { numeric: false, unbound: ['X'], variable: 'X' } };
const facts = (name: string, ...args: string[]) => computeFacts(name, args.map(encodeObject), state);

test('Infer only types, shapes, and result counts and verify matrix dimensions, provenance, and capacity in advance', () => {
  const matrix = '[[2 3 4][1 2 3]]';
  assert.deepEqual(facts('TRAN', matrix), [{ kind: 'matrix', shape: [3, 2] }]);
  assert.deepEqual(facts('*', matrix, '[[1 2][3 4][5 6]]'), [{ kind: 'matrix', shape: [2, 2] }]);
  assert.deepEqual(facts('*', matrix, '[1 2 3]'), [{ kind: 'vector', shape: [2] }]);
  assert.deepEqual(facts('RANM', '{3 4}'), [{ kind: 'matrix', shape: [3, 4] }]);
  assert.deepEqual(facts('IDIV2', '1297', '37'), [{ kind: 'integer' }, { kind: 'integer' }]);
  assert.deepEqual(facts('ADD', '{1 2}', '{3 4}'), [{ kind: 'list', shape: [2] }]);
  assert.deepEqual(facts('+', '{1 2}', '{3 4}'), [{ kind: 'list', shape: [4] }]);
  assert.throws(() => checkSize(facts('RANM', '{999999999999 999999999999}')[0], 100));
  for (const [cmd, ...inputs] of [
    ['DET', matrix], ['*', matrix, matrix], ['RANK', '0'], ['TRAN', "'X'"], ['TRN', "'A'"],
    ['ADD', '{1 2}', '{3}'], ['DOT', '[1 2]', '[3]'], ['SQ', matrix], ['+', "'X'", '3'],
    ['RANM', '{5}'], ['RANM', '{-1 2}'], ['RANM', '{1. 3}'], ['RANM', '{2 2 3}'],
  ]) assert.throws(() => facts(cmd, ...inputs), Error, cmd);
});

test('Model input cannot establish CAS settings or variable state', () => {
  const x = "'X^3+2*X'";
  assert.deepEqual(facts('DERIV', x, "'X'"), [{ kind: 'algebraic', names: ['X'] }]);
  assert.throws(() => facts('DERIV', x, "'Y'"));
  assert.throws(() => facts('DERVX', "'Y^3'"));
  assert.throws(() => computeFacts('DERVX', [encodeObject(x)], { angle: 'RAD' }));
  const numbers = ['3', '2'].map(encodeObject);
  assert.throws(() => computeFacts('IDIV2', numbers, { ...state, angle: 'DEG' }));
  assert.throws(() => computeFacts('GCD', numbers, { ...state, cas: { ...state.cas, numeric: true } }));
});
