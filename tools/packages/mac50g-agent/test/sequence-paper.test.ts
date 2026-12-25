import assert from 'node:assert/strict';
import test from 'node:test';
import { paperDelta, readPaper, verifyPaperStep, type PaperSnapshot } from '../src/sequence/paper.js';
import type { SequenceStack } from '../src/sequence/result.js';

function snapshot(raw: Buffer | string, text: string, lineCount: number, graphicsLineCount = 0, paperID = 'a') {
  const data = Buffer.from(raw);
  const result = readPaper({
    available: true, bytes: data.length, text, lineCount, graphicsLineCount,
    rawBase64: data.toString('base64'), paperID,
  });
  assert.ok(result);
  return result;
}

function integers(...values: number[]): SequenceStack {
  return { depth: values.length, levels: values.map((n, i) => ({ level: i + 1, type: 'integer', value: String(n) })) };
}

const empty = snapshot('', '', 0);
const first = snapshot('42\r\n', '42', 1);
const twice = snapshot('42\r\n42\r\n', '42\n42', 2);
const unavailable = { available: false, bytes: null, text: null };
const none = { available: true, bytes: 0, text: '' };

test('只有同一张纸带、完整原始字节和行数据才可作基线', () => {
  for (const patch of [
    { available: false }, { paperID: undefined }, { paperID: ' ' }, { bytes: undefined }, { bytes: -1 },
    { bytes: 3 }, { bytes: 4.1 }, { lineCount: -1 }, { lineCount: 0 }, { lineCount: 2 }, { text: '42\n' },
    { graphicsLineCount: 2 }, { rawBase64: undefined }, { rawBase64: first.rawBase64 + '\n' },
    { rawBase64: first.rawBase64.slice(0, -1) }, { rawBase64: first.rawBase64.replace('Cg==', 'Ch==') },
  ]) assert.equal(readPaper({ ...first, ...patch }), null, JSON.stringify(patch));
  for (const value of [null, undefined, [], {}, { available: false }, { ...empty, lineCount: 1 }]) {
    assert.equal(readPaper(value), null);
  }
});

test('可读且无新增不同于不可读，也不能拿历史结果确认本步 PR1', () => {
  assert.deepEqual(paperDelta(empty, empty), none);
  assert.deepEqual(verifyPaperStep(first, first, 'DUP', integers(42)), { verified: true, delta: none });
  const result = verifyPaperStep(first, first, 'PR1', integers(42));
  assert.equal(result.verified, false);
  assert.ok(result.issue);
  assert.deepEqual(result.delta, none);
  for (const [a, b] of [[null, null], [null, empty], [first, null]]) {
    assert.deepEqual(paperDelta(a, b), unavailable);
    assert.equal(verifyPaperStep(a, b, undefined, null).verified, false);
  }
});

test('纸带容量按原始字节限制，恰好 1 MiB 可读，超限不采信截断前缀', () => {
  const limit = 1 << 20;
  const full = snapshot(Buffer.alloc(limit, 13), '', 0);
  assert.deepEqual(paperDelta(empty, full), { available: true, bytes: limit, text: '' });
  assert.equal(readPaper({ ...full, bytes: limit + 1, rawBase64: Buffer.alloc(limit + 1, 13).toString('base64') }), null);
  assert.equal(readPaper({ available: false, reason: 'byte_limit' }), null);
});

test('清空重打相同内容、截短、旧字节被改写及元数据倒退均使基线失效', () => {
  for (const after of [
    empty, snapshot('42\r\n', '42', 1, 0, 'b'), snapshot('42\r\n42\r\n', '42\n42', 2, 0, 'b'),
    snapshot('42\r\x0442\r\n', '42\n42', 2), snapshot('42\r\n42\r\n', '43\n42', 2),
    snapshot('42\r\n', '42x', 1), snapshot('42\r\n', '42', 1, 1),
  ]) {
    assert.deepEqual(paperDelta(first, after), unavailable);
    const result = verifyPaperStep(first, after, 'PR1', integers(42));
    assert.equal(result.verified, false);
    assert.deepEqual(result.delta, unavailable);
  }
  assert.deepEqual(paperDelta(twice, first), unavailable);
  assert.deepEqual(paperDelta(snapshot(Buffer.from([27, 1, 31]), '', 1, 1),
    snapshot(Buffer.from([27, 1, 31, 10]), '', 1)), unavailable);
});

test('分步核实重复文字和各步对象，整段增量只包含本次输出', () => {
  const third = snapshot('42\r\n42\r\n-73\r\n', '42\n42\n-73', 3);
  assert.deepEqual(verifyPaperStep(first, twice, 'PR1', integers(42, -73)), {
    verified: true, delta: { available: true, bytes: 4, text: '42' },
  });
  assert.deepEqual(verifyPaperStep(twice, third, 'PR1', integers(-73, 42)), {
    verified: true, delta: { available: true, bytes: 5, text: '-73' },
  });
  assert.deepEqual(paperDelta(first, third), { available: true, bytes: 9, text: '42\n-73' });
  assert.equal(verifyPaperStep(first, twice, 'PR1', integers(-73, 42)).verified, false);
  assert.equal(verifyPaperStep(twice, third, 'PR1', integers(42, -73)).verified, false);
  assert.equal(verifyPaperStep(empty, twice, 'PR1', integers(42)).verified, false);
  assert.equal(verifyPaperStep(first, third, 'PR1', integers(-73)).verified, false);
});

test('非打印步骤即使只多一个无文字的控制码也不能忽略', () => {
  const control = snapshot('42\r\n\r', '42', 1);
  for (const cmd of [undefined, 'DET', 'DROP']) {
    const result = verifyPaperStep(first, control, cmd, null);
    assert.equal(result.verified, false);
    assert.deepEqual(result.delta, { available: true, bytes: 1, text: '' });
  }
  assert.equal(verifyPaperStep(empty, first, 'DUP', integers(42)).verified, false);
});

test('原始字节数不取决于 UTF-8 长度，历史空白行不泄露到增量', () => {
  const raw = Buffer.from([27, 249, 129, 13, 10]); // ECMA-94 的 x̄ 仅占一个字符字节
  const old = snapshot(raw, 'x\u0304', 1);
  const after = snapshot(Buffer.concat([raw, Buffer.from('42\r\n')]), 'x\u0304\n42', 2);
  assert.deepEqual(paperDelta(empty, old), { available: true, bytes: 5, text: 'x\u0304' });
  assert.deepEqual(verifyPaperStep(old, after, 'PR1', integers(42)), {
    verified: true, delta: { available: true, bytes: 4, text: '42' },
  });
  const blank = snapshot('\r\n', '', 1);
  assert.deepEqual(paperDelta(blank, snapshot('\r\n\r\n42\r\n', '\n\n42', 3)),
    { available: true, bytes: 6, text: '\n42' });
});

test('核实原始控制码、内容、份数和折行，不凭相同显示文字或字节数确认', () => {
  for (const after of [
    snapshot('42', '42', 1), snapshot('42\r', '42', 1), snapshot('42\r\x04', '42', 1),
    snapshot('42\0\n', '42', 1), snapshot('43\r\n', '42', 1), snapshot('42\r\n', '43', 1),
    snapshot('42\r\n', '42', 1, 1), snapshot('42\r\n', '4\n2', 2),
  ]) {
    const result = verifyPaperStep(empty, after, 'PR1', integers(42));
    assert.equal(result.verified, false);
    assert.deepEqual(result.delta, { available: true, bytes: after.bytes, text: after.text });
  }
  const long = '1234567890123456789012345';
  const stack: SequenceStack = { depth: 1, levels: [{ level: 1, type: 'integer', value: long }] };
  assert.equal(verifyPaperStep(empty, snapshot(long + '\r\n', long + '\n', 2), 'PR1', stack).verified, true);
  assert.equal(verifyPaperStep(empty, snapshot(long + '\r\n', long, 1), 'PR1', stack).verified, false);
});

test('PR1 对照 ROM 2.15 逻辑行，保留数字、复数分量、引号和数组维度', () => {
  const cases: [Exclude<SequenceStack['levels'][number]['type'], 'unknown'>, string, string][] = [
    ['integer', '-73', '-73'], ['real', '20.', '20.'], ['complex', '(3,4)', '(3.,4.)'],
    ['name', "'X'", "'X'"], ['algebraic', "'X^2'", "'X^2'"], ['list', '{}', '{ }'],
    ['list', '{3 -2.5}', '{ 3 -2.5 }'], ['list', '{(3,4) 2.}', '{ (3.,4.) 2. }'],
    ['vector', '[1.2 3.4]', '[ 1.2 3.4 ]'], ['matrix', '[[1. 2] [3 4]]', '[[ 1. 2 ]\n [ 3 4 ]]'],
    ['matrix', '[[1 2] [3 4]]', '[[ 1 2 ]\n [ 3 4 ]]'],
  ];
  for (const [type, value, printed] of cases) {
    const output = snapshot(printed.replaceAll('\n', '\r\n') + '\r\n', printed, printed.split('\n').length);
    const result = verifyPaperStep(empty, output, 'PR1', { depth: 1, levels: [{ level: 1, type, value }] });
    assert.equal(result.verified, true, value);
  }
  const matrix = snapshot('[[ 1 2 ]]\r\n', '[[ 1 2 ]]', 1);
  for (const value of ['[1 2]', '[[1] [2]]', '[[1] [2 3]]', '[[12]]', '[[2 1]]']) {
    assert.equal(verifyPaperStep(empty, matrix, 'PR1', {
      depth: 1, levels: [{ level: 1, type: 'matrix', value }],
    }).verified, false, value);
  }
});

test('完整堆栈以外不猜测打印对象，不认识的文字编码拒绝确认', () => {
  for (const stack of [
    null, integers(), { depth: 1, levels: [] }, { depth: 1, levels: [{ level: 1, type: 'unknown', value: null }] },
    { depth: 1, levels: [{ level: 1, type: 'string', value: '"42\\n"' }] },
    { depth: 1, levels: [{ level: 1, type: 'string', value: '"ä"' }] },
  ] satisfies (SequenceStack | null)[]) {
    assert.equal(verifyPaperStep(empty, first, 'PR1', stack).verified, false);
  }
});

test('PR1 输出字符串内容，PRST 保留双引号，空串和无新增不能混淆', () => {
  const stack: SequenceStack = { depth: 2, levels: [
    { level: 1, type: 'string', value: '""' }, { level: 2, type: 'string', value: '"123"' },
  ] };
  assert.deepEqual(verifyPaperStep(empty, snapshot('\r\n', '', 1), 'PR1', stack), {
    verified: true, delta: { available: true, bytes: 2, text: '' },
  });
  assert.equal(verifyPaperStep(empty, empty, 'PR1', stack).verified, false);
  const quoted = snapshot('2: "123"\r\n1: ""\r\n\r\n', '2: "123"\n1: ""\n', 3);
  const unquoted = snapshot('2: 123\r\n1: \r\n\r\n', '2: 123\n1: \n', 3);
  assert.equal(verifyPaperStep(empty, quoted, 'PRST', stack).verified, true);
  assert.equal(verifyPaperStep(empty, unquoted, 'PRST', stack).verified, false);
  const one: SequenceStack = { depth: 1, levels: [{ level: 1, type: 'string', value: '"123"' }] };
  assert.equal(verifyPaperStep(empty, snapshot('123\r\n', '123', 1), 'PR1', one).verified, true);
  assert.equal(verifyPaperStep(empty, snapshot('"123"\r\n', '"123"', 1), 'PR1', one).verified, false);
});

test('PRST 按栈底至栈顶、含层号、多行对象和最后一空行逐字节核实', () => {
  const stack: SequenceStack = {
    depth: 3, levels: [
      { level: 1, type: 'matrix', value: '[[1 2] [3 4]]' },
      { level: 2, type: 'integer', value: '37' }, { level: 3, type: 'integer', value: '42' },
    ],
  };
  const text = '3: 42\n2: 37\n1: [[ 1 2 ]\n [ 3 4 ]]\n';
  const actual = (s: string) => snapshot(s.replaceAll('\n', '\r\n') + '\r\n', s, s.split('\n').length);
  assert.deepEqual(verifyPaperStep(empty, actual(text), 'PRST', stack), {
    verified: true, delta: { available: true, bytes: 40, text },
  });
  for (const changed of [
    text.slice(0, -1), text.replace('3: 42\n2: 37', '3: 37\n2: 42'),
    text.replace('3: 42', '1: 42'), text.replace(' [ 3 4 ]]', '1: [ 3 4 ]]'),
    text.replace('2: 37\n', ''), text + '\n' + text,
  ]) assert.equal(verifyPaperStep(empty, actual(changed), 'PRST', stack).verified, false);
  assert.equal(verifyPaperStep(empty, actual('Empty Stack\n'), 'PRST', integers()).verified, true);
  assert.equal(verifyPaperStep(empty, actual('Empty Stack\n'), 'PRST', null).verified, false);
  const deep = '11: 1\n10: 2\n9: 3\n8: 4\n7: 5\n6: 6\n5: 7\n4: 8\n3: 9\n2: 10\n1: 11\n';
  assert.equal(verifyPaperStep(empty, actual(deep), 'PRST', integers(11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1)).verified, true);
});

// 固定竖列和对应的点坐标，独立测试四角、跨行、位序和图形数据中的转义及换行字节。
function lcdPrint() {
  const band = Buffer.concat([Buffer.from([27, 131]), Buffer.alloc(131), Buffer.from([13, 10])]);
  const raw = Buffer.concat(Array(10).fill(band));
  raw[2] = 0x81;
  raw[132] = 0x1b;
  raw[135 + 3] = 0x0d;
  raw[135 * 4 + 8] = 0x0a;
  raw[135 * 9 + 2] = 0x80;
  raw[135 * 9 + 132] = 0x80;
  const pixels = new Uint8Array(131 * 80);
  for (const [x, y] of [[0, 0], [0, 7], [130, 0], [130, 1], [130, 3], [130, 4], [1, 8], [1, 10],
    [1, 11], [6, 33], [6, 35], [0, 79], [130, 79]]) pixels[y * 131 + x] = 1;
  return { raw, pixels };
}

function graphic(raw: Buffer): PaperSnapshot {
  return snapshot(Buffer.concat([Buffer.from('42\r\n'), raw]), '42' + '\n'.repeat(10), 11, 10);
}

test('PRLCD 以真实帧逐像素比较 131×80，空白文字保留新增图形的实际字节数', () => {
  const { raw, pixels } = lcdPrint();
  const after = graphic(raw);
  const result = verifyPaperStep(first, after, 'PRLCD', integers(42), pixels);
  assert.deepEqual(result, { verified: true, delta: { available: true, bytes: 1350, text: '\n'.repeat(9) } });
  const last = snapshot(Buffer.concat([Buffer.from('42\r\n'), raw, Buffer.from('42\r\n')]),
    '42' + '\n'.repeat(11) + '42', 12, 10);
  assert.equal(verifyPaperStep(after, last, 'PR1', integers(42)).verified, true);
  assert.deepEqual(paperDelta(first, last), { available: true, bytes: 1354, text: '\n'.repeat(10) + '42' });
});

test('PRLCD 缺帧、错一像素、错控制码、尾部丢失或多打一份都拒绝确认', () => {
  const { raw, pixels } = lcdPrint();
  const after = graphic(raw);
  for (const frame of [undefined, pixels.subarray(1), Uint8Array.from(pixels, (n, i) => i ? n : 0),
    Uint8Array.from(pixels, (n, i) => i === 10 ? 1 : n), new Uint8Array(131 * 80)]) {
    const result = verifyPaperStep(first, after, 'PRLCD', null, frame);
    assert.equal(result.verified, false);
    assert.deepEqual(result.delta, { available: true, bytes: 1350, text: '\n'.repeat(9) });
  }
  for (const index of [0, 1, 2, 3, 132, 133, 134, 135, 670, 1347, 1348, 1349]) {
    const corrupt = Buffer.from(raw);
    corrupt[index] ^= 0x80;
    assert.equal(verifyPaperStep(first, graphic(corrupt), 'PRLCD', null, pixels).verified, false, String(index));
  }
  for (const changed of [first, graphic(raw.subarray(0, 256)), graphic(raw.subarray(0, -1)),
    graphic(Buffer.concat([raw, raw])), { ...after, graphicsLineCount: 9 }, { ...after, text: after.text + '!' }]) {
    assert.equal(verifyPaperStep(first, changed, 'PRLCD', null, pixels).verified, false);
  }
  assert.equal(verifyPaperStep(first, after, 'PR1', integers(42), pixels).verified, false);
});
