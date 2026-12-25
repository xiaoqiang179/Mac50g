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

test('保留中缀数值、完整复数、幂次和原题中另行指定的求导变量', () => {
  for (const [intent, terms] of [
    ['用栈计算 (83−17) × (12+5)，只留结果。', [['83'], ['17'], ['12'], ['5']]],
    ['按弧度制计算 sin(0.7) + ln(2.5)。', [['0.7'], ['2.5']]],
    ['计算复数 (3+4i) × (2−5i)。', [['(3+4i)', '(3,4)'], ['(2−5i)', '(2,-5)']]],
    ['对多项式 X³+2X 关于 X 求导。', [['X³+2X', "'X^3+2*X'"], ['X', "'X'"]]],
    ['Differentiate X³ + 2X with respect to X.', [['X³ + 2X', "'X^3+2*X'"], ['X', "'X'"]]],
    ['求 X / (2 × 3) 的导数。', [['X / (2 × 3)', "'X/(2*3)'"]]],
    ['尺寸 3 × 5，先录入矩阵。', [['3 × 5', '{3 5}']]],
  ] as const) {
    const grants = terms.map(([text, value]) => user(intent, text, value, intent.lastIndexOf(text)));
    const take = inputLedger(intent, grants);
    for (const [index, grant] of grants.entries()) assert.equal(take(grant.value).index, index, intent);
  }
});

test('原题中的数值、名称、维度和公式不能被截短、拼接或消去分组', () => {
  for (const [intent, text, value = text] of [
    ['-2', '2'], ['− 2', '2'], ['－2', '2'], ['–2', '2'], ['3 × − 2', '2'], ['3 −2', '−2'],
    ['-2', '-2', "'-2'"], ["'X+2'", '2'], ['X −2', '−2'], ['7 ²', '7'],
    ['1.', '1'], ['1234567890.0987654321', '0987654321'], ['1234567890.0987654321', '1234567890.0987'],
    ['1E−12', '12'], ['1.E-7', '7'], ['1,234.56', '1'], ['1,234.56', '234.56'], ['12.0X', '12.0'],
    ['x 1', 'x 1', "'x1'"], ['a 1 + B', 'a 1 + B', "'a1+B'"], ['X+1 .3', 'X+1 .3', "'X+1.3'"],
    ['X+2 3', 'X+2 3', "'X+23'"], ['A1X', 'A1X', "'A1*X'"], ['X − 2', 'X', "'X'"],
    ['X³+2X', 'X³', "'X^3'"], ['X³+2X', '2X', "'2*X'"], ['X³+2X', 'X', "'X'"],
    ['X / (2*3)', '2*3', "'2*3'"], ['X / (2*3)', 'X', "'X'"], ['SIN(X)', 'X', "'X'"],
    ['(X+2)×3', '(X+2)×3', "'X+2*3'"], ['X^2Y', 'Y', "'Y'"], ['X/2Y', 'X/2Y', "'X/2*Y'"],
    ['3×5×7', '3×5', '{3 5}'], ['12 × 3×5', '3×5', '{3 5}'], ['十二阶', '二阶', '{2 2}'],
    ['[[1 2][3 4]]', '[3 4]'], ['[[1 2][3 4]]', '2'], ['{1 2 3}', '2'],
  ]) assert.throws(() => inputLedger(intent, [user(intent, text, value)])(value), /出处/, intent);
});

test('完整英文序数按原位置授权，整数保留逐位拼写且同一片段只能消费一次', () => {
  for (const word of ['0th', '1st', '2nd', '3rd', '4th', '10th', '11th', '12th', '13th',
    '21ST', '32nd', '43rd', '111th', '112th', '113th', '121st', '9007199254740993rd']) {
    const digits = word.slice(0, -2);
    const intent = 'Use the ' + word + '.';
    const grant = user(intent, word, digits);
    const take = inputLedger(intent, [grant, grant]);
    assert.deepEqual(take(digits).source, grant.source, word);
    assert.throws(() => take(digits), /出处/);
  }
});

test('序数不能截短、改写、误配后缀或从其他数值及对象中拆出', () => {
  for (const [intent, part, value] of [
    ['10th', '10', '10'], ['10th', '10th', '1'], ['010th', '010th', '10'],
    ['11st', '11st', '11'], ['112nd', '112nd', '112'], ['13rd', '13rd', '13'], ['21th', '21th', '21'],
    ['110th', '10th', '10'], ['X10th', '10th', '10'], ['10th_1', '10th', '10'], ['10ths', '10th', '10'],
    ['-10th', '10th', '10'], ['3.10th', '10th', '10'], ['10th.5', '10th', '10'],
    ['1E−10th', '10th', '10'], ['1,110th', '110th', '110'], ['10th%', '10th', '10'],
    ['[10th]', '10th', '10'], ["'10th'", '10th', '10'], ['10th²', '10th', '10'],
  ]) assert.throws(() => inputLedger(intent, [user(intent, part, value)])(value), /出处/, intent);
});
