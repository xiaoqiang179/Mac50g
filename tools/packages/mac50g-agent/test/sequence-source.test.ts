import assert from 'node:assert/strict';
import test from 'node:test';
import { compileSequence } from '../src/sequence/compile.js';
import type { SequenceStep } from '../src/sequence/input.js';
import { encodeObject } from '../src/sequence/object.js';
import { proposedInputs } from '../src/sequence/source.js';

test('同值重复录入逐项编号，复制和命令不消耗额外录入', () => {
  const steps: SequenceStep[] = [{ push: '2' }, { cmd: 'DUP' }, { keys: ['enter'] },
    { keys: ['two'] }, { keys: ['enter'] }, { push: '2' }];
  const inputs = proposedInputs(steps);
  assert.deepEqual(inputs, [{ value: '2' }, { value: '2' }, { value: '2' }]);
  const plan = compileSequence({ steps }, inputs, 100);
  assert.ok('steps' in plan);
  assert.deepEqual(plan.steps.flatMap(s => s.actions.flatMap(a => a.type === 'push' ? [a.index] : [])), [0, 1, 2]);
});

test('同一份草稿许可不能换值、调序、改精度或多录一次，原始按键也不例外', () => {
  const a = { push: '1.20' }, b = { push: '-2' };
  const inputs = proposedInputs([a, b]);
  for (const steps of [[{ push: '1.2' }, b], [a, { push: '2' }], [b, a], [a, a],
    [a, b, b], [a, b, { keys: encodeObject(b.push).keys }], [{ keys: encodeObject(b.push).keys }, a]]) {
    const result = compileSequence({ steps }, inputs, 100);
    assert.ok('result' in result);
    assert.equal(result.result.status, 'rejected');
    assert.equal(result.result.error.inputSent, false);
  }
});

test('跨步原始键按实际键序还原，前一条命令或等价写法不干扰下一次录入', () => {
  for (const value of ['1.20', '-5E-2', '(2,-3)', '{1 2}', '[2 3]', '[[2 3][4 5]]']) {
    const keys = encodeObject(value).keys;
    const steps: SequenceStep[] = [{ push: '+2' }, { keys: ['two', 'enter'] },
      { keys: ['leftShift'] }, { keys: ['squareRoot'] }, ...keys.map(key => ({ keys: [key] } as SequenceStep))];
    const inputs = proposedInputs(steps);
    assert.deepEqual(inputs, [{ value: '+2' }, { value: '2' }, { value }]);
    const plan = compileSequence({ steps }, inputs, 100);
    assert.ok('steps' in plan, value);
  }
});

test('未知、拼接或未完成的键序不能产生录入许可', () => {
  for (const keys of [['two'], ['one', 'two', 'enter', 'enter'], ['rightShift', 'backspace'],
    ['soft1', 'enter'], ['alpha', 'one', 'enter']]) {
    const steps = [{ keys }] as SequenceStep[];
    assert.deepEqual(proposedInputs(steps), []);
    const plan = compileSequence({ steps }, [], 100);
    assert.ok('result' in plan);
    assert.equal(plan.result.status, 'rejected');
    assert.equal(plan.result.error.inputSent, false);
  }
});
