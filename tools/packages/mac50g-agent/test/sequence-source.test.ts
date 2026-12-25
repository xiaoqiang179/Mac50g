import assert from 'node:assert/strict';
import test from 'node:test';
import { inputLedger, type InputGrant } from '../src/sequence/source.js';

function user(intent: string, text: string, value = text, start = intent.indexOf(text)): InputGrant {
  return { source: { kind: 'user', text, start }, value };
}

test('逐字符核对原题、符号、精度和有符号指数，不借用局部数字', () => {
  const allowed = [
    ['(83−17) × (12+5)', '17', '17'], ['(83−17) × (12+5)', '5', '5'],
    ['请录入 −0.500', '−0.500', '-0.500'], ['输入 3E−5', '3E−5', '3E-5'],
    ['用 (2−5i)', '(2−5i)', '(2,-5)'], ['(3 + 4i)', '(3 + 4i)', '(3,4)'],
    ['[1, 2]', '[1, 2]', '[1 2]'], ['矩阵 3×5', '3×5', '{3 5}'], ['二阶', '二阶', '{2 2}'],
    ['X³+2X', 'X³+2X', "'X^3+2*X'"], ['关于 X 求导', 'X', "'X'"],
  ];
  for (const [text, source, value] of allowed) {
    assert.deepEqual(inputLedger(text, [user(text, source, value)])(value).source, user(text, source).source);
  }
  for (const [text, part, value = part] of [
    ['-17', '17'], ['7−17', '−17'], ['12.50', '12'], ['12.50', '12.50', '12.5'],
    ['2万', '2'], ['4e−7', '7'], ['4e−7', '4'], ['1E-12', '-12'], ['145×2', '5×2', '{5 2}'],
    ['5×2', '5×2', '{2 5}'], ['(2−5i)', '(2−5i)', '(2,5)'], ['[[1 2]]', '[[1 2]]', '[1 2]'],
    ['X/(2*3)', 'X/(2*3)', "'X/2*3'"], ['AB', 'A', "'A'"], ['新题 5', '7'],
  ]) assert.throws(() => inputLedger(text, [user(text, part, value)])(value), /出处/, text);
});

test('按原文位置消费授权，拒绝重叠片段、伪造默认值和多次使用同一可信对象', () => {
  const text = '17 + 17';
  const first = user(text, '17');
  const second = user(text, '17', '17', 5);
  const take = inputLedger(text, [first, first, second]);
  assert.equal(take('17').index, 0);
  assert.equal(take('17').index, 2);
  assert.throws(() => take('17'));
  const matrix = '[[2 3][5 7]]';
  const grouped = inputLedger(matrix, [user(matrix, matrix), user(matrix, '3')]);
  grouped(matrix);
  assert.throws(() => grouped('3'));
  for (const kind of ['default', 'verified'] as const) {
    const grant = { value: '42', source: { kind, id: 'saved', text: '42' } };
    assert.throws(() => inputLedger('', [{ ...grant, value: '43' }])('43'));
    const saved = inputLedger('', [grant, grant]);
    assert.equal(saved('42').source.kind, kind);
    assert.throws(() => saved('42'));
  }
});
