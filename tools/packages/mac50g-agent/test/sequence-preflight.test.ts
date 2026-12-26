import assert from 'node:assert/strict';
import test from 'node:test';
import { entryKeys } from '../src/rpn-entry.js';
import { type SequenceAuthority, type ValueRef } from '../src/sequence/permissions.js';
import { preflightSequence, type SequenceScene } from '../src/sequence/preflight.js';
import { sequenceReplySchema, type SequenceStack } from '../src/sequence/result.js';

const scene: SequenceScene = {
  model: 'HP50g', rom: '2.15', header: "RAD XYZ DEC R= 'X'", ready: true,
  stack: { depth: 1, levels: [{ level: 1, type: 'integer', value: '73' }] }, identities: ['old'], screenIdentity: 'frame',
};
function permit(intent: string, ...values: string[]): SequenceAuthority {
  return { intent, inputs: values.map(value => ({ value })),
    maxKeys: 256, maxDepth: 10, maxElements: 100 };
}
const press = (...keys: string[]) => ({ keys });
const cmd = (cmd: string) => ({ cmd });
const push = (push: string) => ({ push });
const square = { cmd: 'SQ', args: [{ input: 1 }] };
const printing = (target: ValueRef) => ({ kind: 'object' as const, target });

function reject(steps: unknown[], authority: SequenceAuthority, step: number | null,
    context = scene, code = 'unauthorized') {
  const reply = preflightSequence({ steps }, authority, context);
  assert.ok('result' in reply, JSON.stringify(steps));
  const { result } = sequenceReplySchema.parse(reply);
  assert.equal(result.status, 'rejected');
  assert.deepEqual([result.executed, result.total, result.steps, result.error.step, result.error.code, result.error.inputSent],
    [0, steps.length, [], step, code, false], result.error.message);
  assert.ok(!('keyCount' in reply));
}
function pass(steps: unknown[], authority: SequenceAuthority, context = scene) {
  const plan = preflightSequence({ steps }, authority, context);
  assert.ok('steps' in plan, JSON.stringify(plan));
  assert.deepEqual(plan.steps.map(s => s.op), steps);
  return plan.steps;
}

test('The controller independently verifies state and budget and rejects model grants or mode changes', () => {
  const args = [push('17')];
  const p = permit('输入 17', '17');
  for (const change of [{ ready: false }, { model: 'HP48GX' }, { rom: '2.09' }, { header: 'ALG RAD DEC R=' },
    { header: 'RAD DEC R~' }, { header: '缺少模式' }]) {
    reject(args, p, null, { ...scene, ...change }, 'unsupported_state');
  }
  reject(args, { ...p, maxDepth: 1 }, 1, scene, 'invalid_stack');
  reject(args, { ...p, maxElements: NaN }, null, scene, 'invalid_budget');
  reject(args, p, null, { ...scene, stack: { depth: 2, levels: [] } }, 'invalid_stack');
  reject([cmd('CLEAR')], permit('清空栈'), 1);
  reject([press('rightShift'), press('backspace')], permit('清空栈'), 2);
  reject([cmd('DROP')], permit('清空栈'), 1);
  reject([press('mode')], p, 1, scene, 'unsafe_keys');
  reject([{ push: '17', permissions: p }], p, 1, scene, 'invalid_input');
});

test('Read-only, mixed, and question wording can neither grant nor block the same structured input permission', () => {
  const steps = [push('17')];
  const expected = pass(steps, permit('输入 17', '17'));
  for (const intent of ['只读 17', '请打印 17', '输入 17 然后清空栈', '删除变量并输入 17', '输入 17 并存入 A', '输入 17 并存入 A？']) {
    assert.deepEqual(pass(steps, permit(intent, '17')), expected, intent);
    reject(steps, permit(intent), 1);
  }
});

test('Protect old objects by identity and allow bound copies or in-place updates without discards, burial, or substitution', () => {
  const p = permit('使用已有栈顶和 17', '17');
  const read: SequenceAuthority = { ...p, stack: [{ level: 1, identity: 'old', access: 'read' }] };
  const edit: SequenceAuthority = { ...p, stack: [{ level: 1, identity: 'old', access: 'replace' }] };
  const sequence = [cmd('DUP'), push('17'), cmd('+')];
  reject(sequence, p, 1);
  reject(sequence, read, null, { ...scene, identities: ['changed'] });
  assert.deepEqual(pass(sequence, read).at(-1)?.expected, [{ cmd: '+', args: [{ level: 1 }, { input: 1 }] }, { level: 1 }]);
  reject([push('17'), cmd('+')], read, 2);
  pass([push('17'), cmd('+')], edit);
  reject([cmd('DROP')], edit, 1);
  reject([cmd('NEG'), cmd('DROP')], edit, 2);
  reject([press('negate', 'backspace')], edit, 1);
  reject([cmd('NEG'), cmd('DUP'), cmd('DROP2')], edit, 3);
  pass([cmd('NEG'), cmd('DUP'), cmd('DROP')], edit);
  reject([press(...Array(15).fill(['enter', 'add']).flat())], edit, 1, scene, 'invalid_stack');
  reject([push('17'), cmd('SWAP')], read, 2);
  pass([push('17'), cmd('SWAP'), press('right')], read);
  reject([push('17'), press('enter', 'backspace', 'backspace'), press('backspace')], p, 3);
  reject([push('17'), press('backspace', 'backspace')], p, 2);
  reject([push('17'), cmd('DROP2')], p, 2);
  reject([cmd('DROP')], p, 1, { ...scene, stack: { depth: 0, levels: [] } }, 'invalid_stack');
});

test('Commands and raw keys share ordered print permissions for specific objects, order, copies, and scope', () => {
  const p = permit('求 17 的平方并打印结果', '17');
  const grant = { ...p, prints: [printing(square)] };
  const keys = entryKeys('PR1');
  const before = [push('17'), cmd('SQ')];
  const raw = [press(...keys.slice(0, 2)), press(...keys.slice(2))];
  reject([...before, ...raw], p, 4);
  reject([...before, ...raw, cmd('PR1')], grant, 5);
  reject([push('17'), ...raw], grant, 3);
  reject([...before, cmd('PRST')], grant, 3);
  reject([...before, press(...keys, 'backspace')], grant, 3);
  for (const path of [[cmd('PR1')], raw]) {
    const plan = pass([...before, ...path], grant);
    assert.deepEqual(plan.at(-1)?.print, printing(square));
    assert.deepEqual(plan.at(-1)?.expected, [square, { level: 1 }]);
  }
  // Per-copy grants are independent of the prompt. A change of target,
  // order, or count requires fresh approval.
  const printed = [...before, cmd('PR1')];
  for (const intent of ['求 17 的平方', '求 17 的平方，不要打印结果', '求 17 的平方，如果可以就打印结果']) {
    assert.deepEqual(pass(printed, { ...grant, intent }), pass(printed, grant));
    reject(printed, { ...p, intent }, 3);
  }
  const first = printing({ input: 1 });
  const both = [push('17'), cmd('PR1'), cmd('SQ'), cmd('PR1')];
  pass(both, { ...p, prints: [first, printing(square)] });
  reject(both, { ...p, prints: [printing(square), first] }, 2);
  reject(both, { ...p, prints: [first] }, 4);
});

test('Keep print scopes distinct and check existing stack grants against original identity or exact stack order', () => {
  const stack: SequenceAuthority = { ...permit('打印全栈'), prints: [{ kind: 'stack', levels: [{ level: 1 }] }],
    stack: [{ level: 1, identity: 'old', access: 'read' }] };
  const top: SequenceAuthority = { ...permit('打印栈顶'), prints: [printing({ level: 1 })],
    stack: [{ level: 1, identity: 'old', access: 'read' }] };
  const screen: SequenceAuthority = { ...permit('打印屏幕'), prints: [{ kind: 'screen', identity: 'frame' }] };
  pass([cmd('PR1')], top);
  pass([cmd('PRST')], stack);
  pass([cmd('PRLCD')], screen);
  reject([cmd('PRST')], top, 1);
  reject([cmd('PRLCD')], stack, 1);
  pass([cmd('DUP'), cmd('PR1')], top);
  reject([cmd('DUP'), cmd('SQ'), cmd('PR1')], top, 3);
  reject([cmd('DUP'), cmd('PR1')], { ...top, stack: [] }, 1);
  reject([cmd('PRST')], { ...stack, prints: [{ kind: 'stack', levels: [] }] }, 1);
  reject([cmd('PRST')], { ...stack, stack: [] }, 1);
  reject([cmd('PRST')], stack, null, { ...scene, identities: ['changed'] });
  reject([cmd('PRLCD')], screen, 1, { ...scene, screenIdentity: 'new' });
});

test('Check actual types for accessed objects while leaving untouched unknown objects opaque', () => {
  const p = permit('求 17 的平方', '17');
  const unknown: SequenceStack = { depth: 1, levels: [{ level: 1, type: 'unknown', value: null }] };
  pass([push('17'), cmd('SQ')], p, { ...scene, stack: unknown });
  const ref: SequenceAuthority = { ...permit('将栈顶转置'), stack: [{ level: 1, identity: 'old', access: 'replace' }] };
  reject([cmd('TRAN')], ref, null, { ...scene, stack: unknown }, 'invalid_stack');
  reject([cmd('TRAN')], ref, 1, { ...scene, stack: { depth: 1, levels: [{ level: 1, type: 'name', value: "'A'" }] } }, 'invalid_stack');
});

test('Enforce remaining random counts, actual dimensions, and intermediate capacity across steps', () => {
  const p: SequenceAuthority = {
    ...permit('生成一个 3×5 随机矩阵'), generations: ['RANM'],
    inputs: [{ value: '{3 5}' }],
  };
  const seq = [push('{3 5}'), cmd('RANM')];
  assert.equal(pass(seq, p)[1].generation, 1);
  reject(seq, { ...p, generations: [] }, 2);
  reject(seq, { ...p, maxElements: 14 }, 2, scene, 'invalid_stack');
  reject([push('{5 3}'), cmd('RANM')], p, 1);
  reject([...seq, cmd('DET')], p, 3, scene, 'invalid_stack');
  reject([...seq, press(...entryKeys('RANM'))], p, 3);
  pass([cmd('RAND')], { ...permit('读取上一次随机数'), generations: ['RAND'] });
  reject([cmd('RAND')], permit('生成随机数'), 1);
  const pair = [...seq, cmd('RAND')];
  const both = { ...p, generations: ['RANM', 'RAND'] as const };
  assert.deepEqual(pass(pair, both).map(s => s.generation), [undefined, 1, 2]);
  reject(pair, { ...p, generations: ['RAND', 'RANM'] }, 2);
  reject(pair, p, 3);
  reject([...pair, cmd('RAND')], both, 4);
  reject([press(...entryKeys('RAND'), 'enter')], { ...permit('生成随机数'), generations: ['RAND'] }, 1);
});
