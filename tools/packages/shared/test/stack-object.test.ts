import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeRPLObject, decodeStackNibbles, decodeStackObject, type DecodedRPLObject } from '../src/index.js';

function nibbles(raw: string): Buffer {
  return Buffer.from(Array.from(raw, digit => Number.parseInt(digit, 16)));
}
function read(raw: string) {
  return decodeStackObject(nibbles(raw).toString('base64'));
}

// 本机 HP 50g ROM 2.15 经 encoding_probe 冷启动、按键录入、双读取得。只存实际栈对象，
// 不依赖显示格式、输入字面量或 ROM 文件。数值还包括 Q04、Q07、Q08 的运算结果。
const samples: [DecodedRPLObject['type'], string, string][] = [
  ['integer', '0', '41620600000'],
  ['integer', '-912304', '41620c00004032199'],
  ['integer', '123456789012345678901234567890', '41620420000987654321098765432109876543210'],
  ['real', '0.', '339200000000000000000'],
  ['real', '1.', '339200000000000000010'],
  ['real', '123.45', '339202000000000543210'],
  ['real', '-3.85', '339200000000000005839'],
  ['real', '0.000000000123', '339200990000000003210'],
  ['real', '1.56050841911', '339200001191480506510'],
  ['real', '1.23456789012E-499', '339201052109876543210'],
  ['real', '1.23456789012E499', '339209942109876543210'],
  ['complex', '(26,-7)', '7792010000000000006200000000000000079'],
  ['complex', '(-15,-1.234)', '7792010000000000005190000000000043219'],
  ['name', "'X'", '84e20108541a83'],
  ['name', "'a'", '84e20101641a83'],
  ['name', "'T123'", '84e20404513233341a83'],
  ['algebraic', "'X/(2*3)'", '8ba2084e2010852c372ec3728ed9394f93b2130'],
  ['algebraic', "'3*X^2+2'", '8ba20ec37284e2010852c372790a38ed932c37285b93b2130'],
  ['algebraic', "'X+2.5'", '8ba2084e20108533920000000000000052085b93b2130'],
  ['algebraic', "'X^2.'", '8ba2084e201085169f2790a3b2130'],
  ['string', '"12 3"', 'c2a20d000013230233'],
  ['string', '""', 'c2a2050000'],
  ['list', '{}', '47a20b2130'],
  ['list', '{0 1.2 (3,4) -1}', '47a20ba3723392000000000000002107792000000000000000300000000000000040f9372b2130'],
  ['list', "{'X' 'X/(2*3)'}", '47a2084e2010858ba2084e2010852c372ec3728ed9394f93b2130b2130'],
  ['list', '{{1 2} [2. 3.]}', '47a2047a206b3722c372b21308e9204300033920100002000000000000000000200000000000000030b2130'],
  ['list', '{"12" [2. 3.]}', '47a20c2a209000013238e9204300033920100002000000000000000000200000000000000030b2130'],
  ['vector', '[0 1. 2.5]', '68620ba372c49f2339200000000000000520b2130'],
  ['vector', '[1. 2.]', '8e9204300033920100002000000000000000000100000000000000020'],
  ['vector', '[3 (2,3)]', '68620ec3727792000000000000000200000000000000030b2130'],
  ['vector', '[(3,4) (2,-5)]', '8e920450007792010000200000000000000000030000000000000004000000000000000200000000000000059'],
  ['matrix', '[[1 2.] [3 4]]', '68620686206b372169f2b213068620ec372ad372b2130b2130'],
  ['matrix', '[[1. 2.] [3. 4.]]', '8e92095000339202000020000200000000000000000010000000000000002000000000000000300000000000000040'],
  ['matrix', '[[(1,2) (3,4)] [(5,6) (7,8)]]',
    '8e92099000779202000020000200000000000000000010000000000000002000000000000000300000000000000040' +
    '0000000000000050000000000000006000000000000000700000000000000080'],
];

test('独立栈对象的 9 种类别及精度、维数、复数符号均由原始对象确定', () => {
  for (const [type, value, raw] of samples) assert.deepEqual(read(raw), { type, value }, value);
});

test('小实数常量来自 ROM 的实际列表，保留正负号和小数点', () => {
  const raw = '47a203392010000000000000191baf2c9af278af227af2d5af284af233af2e1af290af2739f2c49f2169f267' +
    '9f2b89f20a9f25b9f2ac9f2fd9f24f9f23392010000000000000103392010000000000001103392010000000' +
    '00000210339201000000000000510339202000000000000010b2130';
  const value = '{-10. -9. -8. -7. -6. -5. -4. -3. -2. -1. 0. 1. 2. 3. 4. 5. 6. 7. 8. 9. 10. 11. 12. 15. 100.}';
  assert.deepEqual(read(raw), { type: 'list', value });
});

test('旧公式接口与对象接口使用同一数组解码，解码不改写传入的 Buffer', () => {
  for (const [type, value, raw] of samples) {
    if (!['algebraic', 'vector', 'matrix'].includes(type)) continue;
    const bytes = nibbles(raw);
    const legacy = decodeRPLObject(bytes);
    assert.deepEqual(bytes, nibbles(raw));
    assert.equal(legacy.objectType, type);
    assert.equal(legacy.formula, value.replaceAll("'", ''));
    assert.ok(legacy.latex);
    assert.deepEqual(decodeStackNibbles(bytes.toString('base64')), legacy);
    assert.equal(decodeRPLObject(nibbles(raw + '0')).formula, undefined);
  }
});

test('逐位置截断、非法 nibble、尾随对象与非规范的 base64 都不能产生新读回', () => {
  for (const [type, , raw] of samples) {
    const encoded = nibbles(raw).toString('base64');
    for (const malformed of ['?' + encoded, encoded + '\n', encoded + '====', '!!!!' + encoded]) {
      assert.equal(decodeStackObject(malformed), undefined);
    }
    assert.equal(read(raw + '6b372'), undefined);
    for (let i = 0; i < raw.length; i++) {
      // 独立名称后面可以没有 RPL_SkipOb 多读取的 5 nibble 尾字。
      if (type !== 'name' || i !== raw.length - 5) assert.equal(read(raw.slice(0, i)), undefined, raw);
      const bytes = nibbles(raw);
      bytes[i] |= 0x10;
      assert.equal(decodeStackObject(bytes.toString('base64')), undefined, raw);
    }
  }
});

test('损坏的长度、尾字、符号、数位、数组尺寸、命令元数与未知类型不能部分解码', () => {
  for (const raw of [
    'fffff', '85b93', 'b2130', '1192010000', '84e20108541a84', '84e2000', '84e2010ff',
    '4162050000', '41620600009', '4162070000a0', '416207000013', '41620fffff10',
    '339200050000000000010', '33920a000000000000010', '339200000000000000011',
    '339200000000000000100', '7792010000000000006200000000000000077',
    'c2a20600001', 'c2a2070000ff', 'c2a2040000', '47a206b372fffffb2130',
    '6862085b93b2130', '68620686206b372b21302c372b2130',
    '68620686206b372b2130686206b3722c372b2130b2130',
    '8e9204300033920300002000000000000000000100000000000000020',
    '8e920430003392010000fffff00000000000000100000000000000020',
    '8e9204300033920100002000000000000000000100000000000000021',
    '8e9204300077920100002000000000000000000100000000000000020',
    '8ba206b37285b93b2130', '8ba206b3726b372b2130', '8ba2084e201085fffffb2130',
  ]) assert.equal(read(raw), undefined, raw);
});

test('拒绝过深容器和后缀命令树，同时读完宽矩阵的最后一个元素', () => {
  for (const start of ['47a20', '68620', '8ba20']) {
    assert.equal(read(start.repeat(4096) + '6b372' + 'b2130'.repeat(4096)), undefined);
  }
  assert.equal(read('8ba206b372' + '67993'.repeat(4096) + 'b2130'), undefined);
  const row = '68620' + '6b372'.repeat(99) + '2c372b2130';
  const expected = '[' + '1 '.repeat(99) + '2]';
  assert.deepEqual(read('68620' + row.repeat(100) + 'b2130'),
    { type: 'matrix', value: '[' + Array(100).fill(expected).join(' ') + ']' });
});
