import assert from 'node:assert/strict';
import test from 'node:test';
import { HP50G_KEYS } from '@mac50g/shared';
import { z } from 'zod';
import {
  MAX_SEQUENCE_STEPS, sequenceInputSchema, sequenceStepSchema, sequenceTool, sequenceToolAfter,
} from '../src/sequence/input.js';

test('保留 HP 对象的原始字符串及按键顺序，不补 ENTER', () => {
  const values = [
    '+00001234567890123456789012345678901234567890', '−.25', '7.', '-0.000', '1.23E-10',
    '{5 5}', '{2 5 8 11}', '[−3 2. 5]', '[[1 2][3 4]]', '[ [1, -2], [.3, +4.00] ]',
    '(2,-5)', '[(-2, 3) (0, -4)]', "'X^3+2*X'", "'SIN(X) + 2'", "'F(A, -(B^2))'", "'Var_1'",
  ];
  const ops = ['DUP', 'IDIV2', 'RANM', 'DET', 'PR1', '+', '−', '*', '∂', '→NUM', 'R→C'];
  const steps = [...values.map(push => ({ push })), { keys: ['leftShift', 'soft3'] }];
  assert.deepEqual(sequenceInputSchema.parse({ steps }), { steps });
  for (const cmd of ops) assert.deepEqual(sequenceStepSchema.parse({ cmd }), { cmd });
});

test('整段只接受 1 到 24 步，顶层禁止附带授权、执行控制或额外字段', () => {
  assert.equal(MAX_SEQUENCE_STEPS, 24);
  const steps = Array.from({ length: 24 }, () => ({ cmd: 'DUP' }));
  assert.deepEqual(sequenceInputSchema.parse({ steps }), { steps });
  for (const value of [
    null, {}, steps, { steps: [] }, { steps: [...steps, { cmd: 'SWAP' }] },
    { steps, intent: '打印' }, { steps, wake: true }, { steps, preservedDepth: 0 },
    { steps, generations: ['RAND'] }, { steps, prints: [] }, { steps, readOnly: false },
    { steps, token: 'secret' }, { steps, timeoutMs: 1 }, { steps, retry: true }, { steps, approved: true },
  ]) assert.equal(sequenceInputSchema.safeParse(value).success, false);
});

test('混合格式、多字段、未知按键与多操作字符串在末步准确定位', () => {
  for (const step of [
    42, 'DET', ['DUP', 'DET'], {}, null, { push: 1 }, { push: '' }, { push: 'X' }, { push: 'DUP' },
    { cmd: 'DET', push: '3' }, { cmd: 'DET', keys: ['one'] }, { cmd: 'DET', retry: 1 }, { keys: [] },
    { keys: ['one', 'ENTER'] }, { keys: 'enter' }, { keys: ['one', 2] }, { keys: ['one'], holdMs: 10 },
    ...['', ' ', '1', '2+3', 'DUP DET', 'DUP;DET', 'DUP\nDROP', 'DROP+SWAP', '<<', '«»'].map(cmd => ({ cmd })),
    ...['1 2 +', '{1 2} DUP', '{1 2} {3}', '3\nDROP', "'X' 'Y'", "'DUP DET'", "'1 2 +'",
      "'X+'", "'SIN(X'", "'X+1' EVAL", '« 1 2 + »', '<< DROP >>', "'<<DROP>>'"].map(push => ({ push })),
  ]) {
    const result = sequenceInputSchema.safeParse({ steps: [{ push: '1' }, { cmd: 'DUP' }, step] });
    assert.deepEqual(result.error?.issues[0].path.slice(0, 2), ['steps', 2], JSON.stringify(step));
  }
});

test('拒绝列数不同、空元素、缺括号、尾随分隔符及伪造的复数', () => {
  for (const push of [
    '[]', '[[]]', '[[1 2][3]]', '[[1 2] [3 4]', '[[1 2][3 4]]]', '[1,2,]', '[1,,2]',
    '[[1 2][]]', '[[1 2]3[4 5]]', '[[1 2][3 4]] [[1]]', '[1 [2]]', '[1 DROP]', '[1.2.3]',
    '{1,,2}', '{1;2}', '(1)', '(1,2,3)', '(3,4) (2,5)', '1e', '1-2',
  ]) assert.equal(sequenceStepSchema.safeParse({ push }).success, false, push);
});

test('模型工具描述由同一 Zod 输入生成，三种对象均严格互斥，键名取自共享机型定义', () => {
  const { $schema, ...schema } = z.toJSONSchema(sequenceInputSchema, { io: 'input' });
  assert.equal(sequenceTool.name, 'execute_sequence');
  assert.deepEqual(sequenceTool.inputSchema, schema);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['steps']);
  assert.deepEqual(Object.keys(schema.properties!), ['steps']);
  const { steps } = JSON.parse(JSON.stringify(schema)).properties;
  assert.deepEqual([steps.minItems, steps.maxItems], [1, 24]);
  const branches = steps.items.anyOf;
  assert.deepEqual(branches.map((b: { required: string[] }) => b.required), [['push'], ['cmd'], ['keys']]);
  for (const branch of branches) assert.equal(branch.additionalProperties, false);
  assert.deepEqual(branches[2].properties.keys.items.enum, HP50G_KEYS);
});

test('剩余步数在工具说明和参数中一致，不修改全局额度，也不开放空提案', () => {
  for (const used of [0, 2, 23]) {
    const tool = sequenceToolAfter(used);
    const max = MAX_SEQUENCE_STEPS - used;
    assert.ok(tool.description?.includes('还可提交 ' + max + ' 步'));
    assert.equal(JSON.parse(JSON.stringify(tool.inputSchema)).properties.steps.maxItems, max);
  }
  for (const used of [-1, 1.5, 24, 25]) assert.throws(() => sequenceToolAfter(used));
  assert.deepEqual(sequenceTool, sequenceToolAfter(0));
});
