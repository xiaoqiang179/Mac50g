import assert from 'node:assert/strict';
import test from 'node:test';
import { mayGenerate, printCommand, printScope, splitPrint } from '../src/operation-scope.js';
import { planSchema } from '../src/planning/request.js';

test('区分打印范围，显式排除其他范围不扩大授权', () => {
  for (const [intent, scope, command] of [
    ['现在只把这个结果打印一份，别印整个栈。', 'result', 'PR1'],
    ['只打印第一层', 'top', 'PR1'], ['Print the stack top', 'top', 'PR1'],
    ['打印这个数组', 'object', undefined], ['打印对象 #2', 'object', undefined],
    ['打印整个栈，不要打印屏幕', 'stack', 'PRST'], ['print screen', 'screen', 'PRLCD'],
    ['打印机有纸吗？', undefined, undefined], ['教我打印栈顶', undefined, undefined],
    ['不要打印结果', undefined, undefined], ['先确认，再打印栈顶。', undefined, undefined],
    ['别打印原矩阵和结果', undefined, undefined], ['请分别打印原矩阵和秩', undefined, undefined],
    ['生成随机矩阵并计算 rank，计算完成后打印这个矩阵和秩，矩阵 10*10', undefined, undefined],
    ['print top twice', undefined, undefined], ['打印两份结果', undefined, undefined],
    ['打印栈顶和屏幕', undefined, undefined], ['打印全栈，打印结果', undefined, undefined],
    ['打印原矩阵与屏幕', undefined, undefined], ['生成一个随机矩阵并打印结果和原矩阵', undefined, undefined],
    ['打印这个结果并打印这个结果', undefined, undefined], ['只打印 #1 和 #2', undefined, undefined],
    ['打印结果，别印结果', undefined, undefined], ['先别打印。', undefined, undefined],
  ] as const) {
    assert.equal(printScope(intent), scope, intent);
    assert.equal(printCommand(printScope(intent)), command, intent);
  }
});

test('复合请求按动作判断生成和打印权限，逗号不改变打印宾语或来源', () => {
  for (const join of ['并', '，再', '，然后', '，', '并且']) {
    const task = '计算一个随机 10x10 矩阵的秩';
    const effect = '将这个矩阵打印到纸带上';
    const intent = task + join + effect;
    assert.deepEqual(splitPrint(intent), { task, effect }, intent);
    assert.equal(mayGenerate(intent, 'RANM'), true);
    assert.equal(printScope(intent), 'object');
    assert.equal(printScope(task + join + '打印结果'), 'result');
    assert.equal(mayGenerate('求刚才生成的矩阵的秩' + join + effect, 'RANM'), false);
  }
  const intent = '计算一个随机行列式的 rank 并将此矩阵打印到纸带上';
  assert.equal(mayGenerate(intent, 'RANM'), true);
  assert.equal(printCommand(printScope(intent)), undefined);
  assert.equal(mayGenerate('请解释，生成一个 3×3 随机矩阵并打印结果', 'RANM'), false);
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
