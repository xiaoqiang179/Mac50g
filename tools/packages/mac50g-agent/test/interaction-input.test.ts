import assert from 'node:assert/strict';
import test from 'node:test';
import { HP50G_KEYS } from '@mac50g/shared';
import { commandKeys, operation, segments, type Keyboard } from '../src/interaction/input.js';

// The test fixture uses printed key legends, including blanks, from the native 50g keyboard.
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const letters = ['soft1', 'soft2', 'soft3', 'soft4', 'soft5', 'soft6', 'apps', 'mode', 'toolbox', 'variables',
  'store', 'next', 'history', 'evaluate', 'quote', 'symbolic', 'power', 'squareRoot', 'sine', 'cosine', 'tangent',
  'exponent', 'negate', 'variable', 'reciprocal', 'divide'];
const captions: Record<string, string[]> = {
  quote: ["'"], negate: ['+/−', '≠', '='], add: ['+', '{ }'], subtract: ['−', '( )', '_'],
  multiply: ['×', '[ ]'], divide: ['÷', 'ABS'], space: ['SPC', 'π', ','], decimal: ['.'],
  exponent: ['EEX', '10ˣ', 'LOG'], power: ['Yˣ', 'eˣ', 'LN'], squareRoot: ['√X', 'X²', 'ˣ√Y'],
  sine: ['SIN', 'ASIN'], enter: ['ENTER', 'ANS', '→NUM'], evaluate: ['EVAL', 'PRG', 'CHARS'],
};
const device: Keyboard = {
  keys: [...HP50G_KEYS],
  legends: HP50G_KEYS.map(key => {
    const index = letters.indexOf(key);
    const [normal = '', leftShift = '', rightShift = ''] = captions[key] ??
      (digits.includes(key) ? [String(digits.indexOf(key))] : []);
    return { key, normal, leftShift, rightShift, alpha: index < 0 ? '' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[index] };
  }),
};

function push(text: string) {
  const [segment] = segments(operation.parse({ steps: [{ push: text }], purpose: 'Enter one object.' }), device);
  return segment.gestures.map(gesture => 'key' in gesture ? gesture.key : assert.fail('Expected taps'));
}

test('Keyboard inscriptions choose the actual layer, including omitted operand placeholders', () => {
  assert.deepEqual(commandKeys('→NUM', device), ['rightShift', 'enter']);
  assert.deepEqual(commandKeys('->NUM', device), ['rightShift', 'enter']);
  assert.deepEqual(commandKeys('√', device), ['squareRoot']);
  assert.deepEqual(commandKeys('√X', device), ['squareRoot']);
  assert.deepEqual(commandKeys('^', device), ['power']);
  assert.deepEqual(commandKeys('X²', device), ['leftShift', 'squareRoot']);
  assert.deepEqual(commandKeys('*', device), ['multiply']);
  assert.deepEqual(commandKeys('÷', device), ['divide']);
  assert.deepEqual(commandKeys('ASIN', device), ['leftShift', 'sine']);
  assert.deepEqual(commandKeys('RND', device), ['alpha', 'squareRoot', 'alpha', 'evaluate', 'alpha', 'soft4', 'enter']);
  const other = structuredClone(device);
  Object.assign(other.legends!.find(key => key.key === 'history')!, { rightShift: 'OTHER', alpha: 'Ω' });
  assert.deepEqual(commandKeys('OTHER', other), ['rightShift', 'history']);
  assert.throws(() => commandKeys('NAME', other), /ALPHA/);
});

test('Enter numeric containers and complex values without floating-point conversion or intermediate submissions', () => {
  assert.deepEqual(push('−.20E−03'), ['zero', 'decimal', 'two', 'zero', 'negate', 'exponent', 'zero', 'three', 'negate', 'enter']);
  assert.deepEqual(push('0007.'), ['zero', 'zero', 'zero', 'seven', 'decimal', 'enter']);
  assert.deepEqual(push('{1 2}'), ['leftShift', 'add', 'one', 'space', 'two', 'enter']);
  assert.deepEqual(push('[1 (−2,3)]'), ['leftShift', 'multiply', 'one', 'space', 'leftShift', 'subtract',
    'two', 'negate', 'rightShift', 'space', 'three', 'right', 'enter']);
  assert.deepEqual(push('[[1,2],[3,4]]'), ['leftShift', 'multiply', 'leftShift', 'multiply', 'one', 'space',
    'two', 'right', 'leftShift', 'multiply', 'three', 'space', 'four', 'enter']);
});

test('Quoted names retain case and unregistered functions use ordinary editor syntax', () => {
  assert.deepEqual(push("'Ab7'"), ['quote', 'alpha', 'soft1', 'alpha', 'leftShift', 'soft2', 'seven', 'enter']);
  assert.deepEqual(push("'FA(2,3)'"), ['quote', 'alpha', 'soft6', 'alpha', 'soft1', 'leftShift', 'subtract',
    'two', 'rightShift', 'space', 'three', 'right', 'enter']);
  const formula = push("'((√(123.45^2+67.89^2)+9876.543^(1./3.))/(LN(2026.)+LOG(365.)))*(1.+3.75/100.)^12'");
  assert.deepEqual(formula.slice(0, 9), ['quote', 'leftShift', 'subtract', 'leftShift', 'subtract',
    'squareRoot', 'leftShift', 'subtract', 'one']);
  assert.equal(formula.filter(key => key === 'enter').length, 1);
  assert.equal(formula.at(-1), 'enter');
  assert.ok(formula.length <= 256);
});

test('Unsupported text fails before dispatch while physical gestures can use keys without printed legends', () => {
  for (const text of ['1 2', '[1 2] DUP', '[[1 2][3]]', "'X+☃'", "'X' EVAL", "'√('"]) {
    assert.throws(() => push(text), /Step 1 before input/);
  }
  const input = { purpose: 'Explore the current menu.', steps: [{ keys: ['soft1'], expecting: { label: 'OK' } }] };
  assert.deepEqual(segments(operation.parse(input), { keys: ['soft1'] }),
    [{ gestures: [{ key: 'soft1' }], expecting: { label: 'OK' } }]);
  assert.throws(() => segments(operation.parse(input), { keys: ['soft2'] }), /physical key/);
});

test('Submit a complete rectangular object and its following commands in one decision without losing precision', () => {
  const rows = [[1, '-0.50'], ['123456789012345678901', 0]];
  const batch = operation.parse({ purpose: 'Calculate.', steps: [{ push: rows }, { cmd: 'DUP' }, { cmd: 'RANK' }] });
  const encoded = segments(batch, device);
  assert.equal(encoded.length, 3);
  assert.deepEqual(encoded[0].gestures, push('[[1 -0.50] [123456789012345678901 0]]').map(key => ({ key })));
  assert.deepEqual(encoded.slice(1).map(row => row.gestures), ['DUP', 'RANK'].map(name =>
    commandKeys(name, device).map(key => ({ key }))));
  for (const invalid of [[], [[1], [1, 2]], [[1, '2 3']], [['X']], [[Number.MAX_SAFE_INTEGER + 1]]]) {
    assert.equal(operation.safeParse({ purpose: 'Enter.', steps: [{ push: invalid }] }).success, false);
  }
});

test('A direct gesture and its nested form produce the same review and physical sequence', () => {
  const gestures = [{ chord: ['leftShift', 'quote'], ms: 100 }, { key: 'mode', ms: 80 }, 'soft1'];
  const parse = (steps: unknown[]) => operation.parse({ purpose: 'Navigate.', steps });
  const direct = parse(gestures);
  const nested = parse(gestures.map(gesture => ({ keys: [gesture] })));
  assert.deepEqual(direct, nested);
  assert.deepEqual(segments(direct, device), segments(nested, device));
  assert.equal(operation.safeParse({ purpose: 'Navigate.', steps: [{ ...gestures[0] as object, cmd: 'X' }] }).success, false);
});
