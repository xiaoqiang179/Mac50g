import assert from 'node:assert/strict';
import test from 'node:test';
import { printCommand, printScope } from '../src/operation-scope.js';
import { planSchema } from '../src/planning/request.js';

test('区分打印范围，显式排除其他范围不扩大授权', () => {
  for (const [intent, scope, command] of [
    ['现在只把这个结果打印一份，别印整个栈。', 'result', 'PR1'],
    ['只打印第一层', 'top', 'PR1'], ['Print the stack top', 'top', 'PR1'],
    ['打印这个数组', 'object', undefined], ['打印对象 #2', 'object', undefined],
    ['打印整个栈，不要打印屏幕', 'stack', 'PRST'], ['print screen', 'screen', 'PRLCD'],
    ['打印机有纸吗？', undefined, undefined], ['教我打印栈顶', undefined, undefined],
    ['不要打印结果', undefined, undefined], ['先确认，再打印栈顶。', undefined, undefined],
    ['print top twice', undefined, undefined], ['打印两份结果', undefined, undefined],
    ['打印栈顶和屏幕', undefined, undefined], ['打印全栈，打印结果', undefined, undefined],
    ['打印结果，别印结果', undefined, undefined], ['先别打印。', undefined, undefined],
  ] as const) {
    assert.equal(printScope(intent), scope, intent);
    assert.equal(printCommand(printScope(intent)), command, intent);
  }
});

test('在第一步发键前检验打印授权和目标，模型参数不能把其他范围变成 PR1', () => {
  const request = '先求栈顶行列式，';
  const steps = [{ action: 'DET', source: 'stack' }, { action: 'PR1', source: 'previous' }];
  for (const suffix of ['然后打印全栈', '打印屏幕', '不要打印结果', '打印刚才的矩阵', '打印结果两次']) {
    assert.throws(() => planSchema(request + suffix).parse({ steps }), /PR1|invalid_union/, suffix);
  }
  assert.deepEqual(planSchema(request + '打印结果').parse({ steps }), steps);
  for (const text of ['打印第一层', '打印栈顶', '打印这个结果']) {
    assert.equal(planSchema(text).parse({ steps: [{ action: 'PR1', source: 'stack' }] }).length, 1);
  }
});
