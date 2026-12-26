import assert from 'node:assert/strict';
import test from 'node:test';
import { HP50G_KEYS } from '@mac50g/shared';
import { numberKeys } from '../src/number-entry.js';
import { matrixEntryRows } from '../src/matrix.js';
import { entryKeys } from '../src/rpn-entry.js';
import { encodeObject } from '../src/sequence/object.js';

test('Encode exact integers digit by digit and keep real decimal points, trailing zeros, and exponent signs', () => {
  const long = '+00001234567890123456789012345678901234567890';
  assert.deepEqual(encodeObject(long), { kind: 'integer', text: long, keys: numberKeys(long) });
  for (const text of ['−.25', '7.', '-0.000', '+012.00']) {
    assert.deepEqual(encodeObject(text), { kind: 'real', text, keys: numberKeys(text) });
  }
  assert.deepEqual(encodeObject('−1.23e−10').keys,
    ['one', 'decimal', 'two', 'three', 'negate', 'exponent', 'one', 'zero', 'negate', 'enter']);
  assert.equal(encodeObject('1E2').kind, 'real');
});

test('Check 12 significant digits and normalized exponents for each real and each complex component', () => {
  for (const text of [
    '000.00123456789012000', '−9.99999999999E+499', '1.00000000000E−499', '0.000000000000000',
    '0.1E500', '10.E−500',
    '1234567890123', '{1234567890123 1}', '[1234567890123 1]', '[[1234567890123 1]]',
    "'X+1234567890123'", '(1234567890120,0)',
  ]) assert.doesNotThrow(() => encodeObject(text), text);
  for (const text of [
    '1.234567890123', '1234567890123E-2', '[[1.234567890123]]', '{1234567890123.}',
    '(1234567890123,0)', '[3 (0,1234567890123)]', "'X+1.000000000001'",
  ]) assert.throws(() => encodeObject(text), /12 significant digits/, text);
  for (const text of ['1E500', '1E−500', '.1E-499', '10E499', '{(0,1E500)}', "'X/1E-500'"]) {
    assert.throws(() => encodeObject(text), /exponent/, text);
  }
});

test('Q07 enters the real and imaginary pair together without a mode change or separate submissions', () => {
  assert.deepEqual(encodeObject('(3,4)'), {
    kind: 'complex', text: '(3,4)', keys: ['leftShift', 'subtract', 'three', 'rightShift', 'space', 'four', 'enter'],
  });
  assert.deepEqual(encodeObject('( 2, −5 )').keys,
    ['leftShift', 'subtract', 'two', 'rightShift', 'space', 'five', 'negate', 'enter']);
});

test('Keep list, vector, and matrix dimensions and literal elements intact across commas in complex numbers', () => {
  assert.deepEqual(encodeObject('{5 5}'), {
    kind: 'list', text: '{5 5}', shape: [2], elements: ['5', '5'], keys: entryKeys('{5 5}'),
  });
  assert.deepEqual(encodeObject('{}').shape, [0]);
  assert.deepEqual(encodeObject('[(1,-2) 3]'), {
    kind: 'vector', text: '[(1,-2) 3]', shape: [2], elements: ['(1,-2)', '3'],
    keys: ['leftShift', 'multiply', 'leftShift', 'subtract', 'one', 'rightShift', 'space', 'two', 'negate',
      'right', 'space', 'three', 'enter'],
  });
  const text = '[ [1, −2], [.3, +4.00] ]';
  assert.deepEqual(encodeObject(text), {
    kind: 'matrix', text, shape: [2, 2], elements: ['1', '−2', '.3', '+4.00'],
    keys: matrixEntryRows([['1', '−2'], ['.3', '+4.00']]).flat(),
  });
  const mixed = encodeObject('[[1E2 (−2, 3)][4 5]]');
  assert.deepEqual(mixed.elements, ['1E2', '(−2, 3)', '4', '5']);
  assert.deepEqual(mixed.shape, [2, 2]);
  assert.deepEqual(mixed.keys.slice(-8), ['right', 'right', 'leftShift', 'multiply', 'four', 'space', 'five', 'enter']);
});

test('Distinguish names from expressions and preserve powers, grouping, and case with explicit variable keys', () => {
  const x = ['alpha', 'variable'];
  assert.deepEqual(encodeObject("'X'"), { kind: 'name', text: "'X'", keys: ['quote', ...x, 'enter'], names: ['X'] });
  assert.deepEqual(encodeObject("'a1'").keys, ['quote', 'alpha', 'leftShift', 'soft1', 'one', 'enter']);
  const poly = encodeObject("'X^3+2*X'");
  assert.equal(poly.kind, 'algebraic');
  assert.deepEqual(poly.names, ['X']);
  assert.deepEqual(poly.keys, ['quote', ...x, 'power', 'three', 'add', 'two', 'multiply', ...x, 'enter']);
  assert.deepEqual(encodeObject("'(X+2)×3'").keys,
    ['quote', 'leftShift', 'subtract', ...x, 'add', 'two', 'right', 'multiply', 'three', 'enter']);
  assert.deepEqual(encodeObject("'X÷(2*3)'").keys,
    ['quote', ...x, 'divide', 'leftShift', 'subtract', 'two', 'multiply', 'three', 'right', 'enter']);
  assert.deepEqual(encodeObject("'SIN(X) + 2'").keys, ['quote', 'sine', ...x, 'right', 'add', 'two', 'enter']);
  assert.deepEqual(encodeObject("'A1+(B^2)−A1'").names, ['A1', 'B']);
});

test('Submit one object at a time and reject unverifiable names, functions, matrices, and executable statements', () => {
  for (const text of ['4', '1e-3', '{}', '{2. −4}', '[1 (3,4)]', '[[1.2E-3][−2]]', "'X'", "'COS(Y1)'"]) {
    const { keys } = encodeObject(text);
    assert.deepEqual(keys.filter(key => key === 'enter'), ['enter']);
    assert.equal(keys.at(-1), 'enter');
    assert.ok(keys.every(key => (HP50G_KEYS as readonly string[]).includes(key)));
  }
  for (const text of [
    '[[1 2][3]]', '[1,,2]', '[1 DROP]', '{} DUP', '1 2 +', '3\nCLEAR', '(1,2,3)', '« 1 2 + »',
    "'PR1'", "'DATE'", "'DROP'", "'CLEAR'", "'SIN'", "'e'", "'i'", "'A_1'", "'3'", "'(X)'", "'+X'", "'X*+3'",
    "'X' EVAL", "'X+DROP'", "'F(X)'", "'SIN(1,2)'", "'PURGE(X)'", "'X+PR1(2)'", "'X\nY'",
  ]) assert.throws(() => encodeObject(text), Error, text);
});
