import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesPrintedObject, type Paper } from '../src/print-lines.js';

const empty: Paper = { available: true, bytes: 0, text: '', lineCount: 0, graphicsLineCount: 0 };
const stack = { available: true, depth: 1 };

// Stack formulas, tape text, and byte deltas below came from an isolated HP 50g ROM 2.15.
test('Verify one new matrix after existing tape, including nested brackets, rows, and element boundaries', () => {
  const before = { ...empty, text: '60', lineCount: 1, bytes: 4 };
  const matrix = { ...stack, objectType: 'matrix', formula: '[[2 -8 -7] [9 -8 7] [-7 -2 -3]]' };
  const text = '60\n[[ 2 -8 -7 ]\n [ 9 -8 7 ]\n [ -7 -2 -3 ]]';
  const after = { ...before, text, lineCount: 4, bytes: 47 };
  assert.ok(matchesPrintedObject(before, after, matrix));
  for (const changed of [
    { text: text.replace('60', '61') }, { text: text.replace('-7', ' 7') },
    { text: text.replace('-8 7', '-87 ') }, { text: text.replace(']\n [', '    ') },
    { text: text.slice(0, -1) }, { text: text + text.slice(2), lineCount: 7, bytes: 90 },
    { graphicsLineCount: 1 }, { lineCount: 5 }, { bytes: 4 }, { bytes: 49 }, { available: false },
  ]) assert.equal(matchesPrintedObject(before, { ...after, ...changed }, matrix), false);
});

test('Tape wrapping after a minus sign or inside an integer must preserve individual numbers', () => {
  const matrix = { ...stack, objectType: 'matrix', formula: '[[12345678901234567890123456789012345678901234567890 4]]' };
  const text = '[[ 1234567890123456789012\n345678901234567890123456\n7890 4 ]]';
  const after = { ...empty, text, lineCount: 3, bytes: 60 };
  assert.ok(matchesPrintedObject(empty, after, matrix));
  assert.equal(matchesPrintedObject(empty, { ...after, text: text.replace('2\n3', '\n23') }, matrix), false);
  assert.equal(matchesPrintedObject(empty, { ...after, text: text.replace('7890 4', '789 04') }, matrix), false);

  const row = { ...stack, objectType: 'matrix', formula: '[[9 7 -5 0 0 3 5 -6 -4 -3]]' };
  const split = { ...empty, text: '[[ 9 7 -5 0 0 3 5 -6 -4 -\n3 ]]', lineCount: 2, bytes: 31 };
  assert.ok(matchesPrintedObject(empty, split, row));
  assert.equal(matchesPrintedObject(empty, { ...split, text: split.text.replace('-\n3', '\n-3') }, row), false);
});

test('Include the final blank line when an integer ends at the wrap boundary', () => {
  const input = { ...stack, objectType: 'integer', text: '1234512345123451234512345' };
  const after = { ...empty, text: input.text + '\n', lineCount: 2, bytes: 27 };
  assert.ok(matchesPrintedObject(empty, after, input));
  assert.equal(matchesPrintedObject(empty, { ...after, text: input.text, lineCount: 1 }, input), false);
});

test('Distinguish vectors from one-row matrices and compare each value type in its PR1 format', () => {
  for (const [objectType, value, text] of [
    ['vector', '[1 -2 3]', '[ 1 -2 3 ]'], ['matrix', '[[1 -2 3]]', '[[ 1 -2 3 ]]'],
    ['integer', '60', '60'], ['real', '-12.34', '-12.34'], ['real', '10', '10.'],
    ['complex', '(1,2)', '(1.,2.)'], ['string', '123', '123'], ['algebraic', 'X^2', "'X^2'"],
  ]) {
    const input = { ...stack, objectType, text: value };
    const after = { ...empty, text, bytes: text.length + 2, lineCount: 1 };
    assert.ok(matchesPrintedObject(empty, after, input), objectType);
    assert.equal(matchesPrintedObject(empty, { ...after, text: text + '\n' + text }, input), false);
  }
  const vector = { ...stack, objectType: 'vector', formula: '[1 23]' };
  const after = { ...empty, bytes: 10, text: '[ 12 3 ]', lineCount: 1 };
  assert.equal(matchesPrintedObject(empty, after, vector), false);
  assert.equal(matchesPrintedObject(empty, after, { ...vector, objectType: 'matrix' }), false);
});

test('Reject print claims for missing objects, insufficient evidence, or irregular matrices', () => {
  const value = { ...stack, objectType: 'integer', text: '60' };
  const after = { available: true, bytes: 4, text: '60' };
  const before = { available: true, bytes: 0, text: '' };
  assert.ok(matchesPrintedObject(before, after, value));
  assert.equal(matchesPrintedObject(before, after, { ...value, available: false }), false);
  assert.equal(matchesPrintedObject(before, after, { ...value, text: undefined }), false);
  assert.equal(matchesPrintedObject({ ...before, available: false }, after, value), false);
  assert.equal(matchesPrintedObject(before, after, { ...stack, objectType: 'matrix', formula: '[[1] [2 3]]' }), false);
});
