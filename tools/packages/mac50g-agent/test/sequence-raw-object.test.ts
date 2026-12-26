import assert from 'node:assert/strict';
import test from 'node:test';
import { numberKeys } from '../src/number-entry.js';
import { entryKeys } from '../src/rpn-entry.js';
import { commandPaths } from '../src/sequence/command.js';
import { encodeObject } from '../src/sequence/object.js';
import { decodeRawObject } from '../src/sequence/raw-object.js';

test('Recover numeric objects from raw keys with digits, signs, complex values, and matrix rows intact', () => {
  for (const [value, expected = value] of [
    ['+000123456789012345678901234567890', '000123456789012345678901234567890'],
    ['−.2500', '-0.2500'], ['7.'], ['-0.000'], ['-1.23e−10', '-1.23E-10'], ['1E+002', '1E002'],
    ['.' + '0'.repeat(99)], ['-.' + '0'.repeat(98)],
    ['( 2, −5 )', '(2,-5)'], ['{}'], ['{1, +2}', '{1 2}'], ['{(1,-2) 3E-4}'],
    ['[-3. (4,5)]'], ['[[1E2 (-2,3)][4 5]]'], ['[[1]]'], ['[[1 2 3][4 5 6]]'],
  ]) {
    const keys = Object.freeze(encodeObject(value).keys);
    const actual = decodeRawObject(keys);
    assert.equal(actual, expected, value);
    assert.deepEqual(encodeObject(actual).keys, keys);
  }
});

test('Reject commands, combined actions, uncommitted objects, and invalid encodings disguised as values', () => {
  for (const { keys, name } of commandPaths()) assert.equal(decodeRawObject(keys), undefined, name);
  for (const keys of [
    [], ['one'], ['one', 'enter', 'enter'], ['one', 'enter', 'two', 'enter'], ['one', 'add', 'enter'],
    ['rightShift', 'backspace', 'enter'], entryKeys('CLEAR'), entryKeys('STO'), ['soft1', 'enter'],
    ['decimal', 'two', 'enter'], ['one', 'negate', 'two', 'enter'], ['one', 'exponent', 'enter'],
    ['one', 'exponent', 'five', 'zero', 'zero', 'enter'], numberKeys('1.234567890123'),
    ['leftShift', 'add', 'space', 'one', 'enter'], ['leftShift', 'subtract', 'one', 'space', 'two', 'enter'],
    encodeObject('[(1,2)]').keys.filter(key => key !== 'right'),
    [...encodeObject('[[1 2][3 4]]').keys.slice(0, -3), 'enter'],
  ]) assert.equal(decodeRawObject(keys), undefined, keys.join(' '));
});
