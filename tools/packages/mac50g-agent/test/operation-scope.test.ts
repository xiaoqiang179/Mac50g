import assert from 'node:assert/strict';
import test from 'node:test';
import { mayGenerate, printOnly, printScope, splitPrint } from '../src/operation-scope.js';
import { draftSequence } from '../src/sequence/review.js';

test('区分打印范围，显式排除其他范围不扩大授权', () => {
  for (const [intent, scope] of [
    ['现在只把这个结果打印一份，别印整个栈。', 'result'],
    ['只打印第一层', 'top'], ['Print the stack top', 'top'],
    ['打印这个数组', 'object'], ['打印对象 #2', 'object'],
    ['打印整个栈，不要打印屏幕', 'stack'], ['print screen', 'screen'],
    ['打印机有纸吗？', undefined], ['教我打印栈顶', undefined],
    ['不要打印结果', undefined], ['先确认，再打印栈顶。', undefined],
    ['别打印原矩阵和结果', undefined], ['请分别打印原矩阵和秩', undefined],
    ['生成随机矩阵并计算 rank，计算完成后打印这个矩阵和秩，矩阵 10*10', undefined],
    ['print top twice', undefined], ['打印两份结果', undefined],
    ['打印栈顶和屏幕', undefined], ['打印全栈，打印结果', undefined],
    ['打印原矩阵与屏幕', undefined], ['生成一个随机矩阵并打印结果和原矩阵', undefined],
    ['打印这个结果并打印这个结果', undefined], ['只打印 #1 和 #2', undefined],
    ['打印结果，别印结果', undefined], ['先别打印。', undefined],
  ] as const) {
    assert.equal(printScope(intent), scope, intent);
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
  assert.equal(printScope(intent), 'object');
  assert.equal(mayGenerate('请解释，生成一个 3×3 随机矩阵并打印结果', 'RANM'), false);
});

test('在第一步发键前检验打印授权和目标，模型参数不能把其他范围变成 PR1', () => {
  const draft = (suffix: string) => draftSequence('计算 2 的平方并' + suffix, {
    steps: [{ push: '2' }, { cmd: 'DUP' }, { cmd: '*' }, { cmd: 'PR1' }],
  }, { shutdown: true, depth: 0 });
  for (const suffix of ['打印全栈', '打印屏幕', '不要打印结果', '打印结果？']) {
    const reply = draft(suffix);
    assert.ok('result' in reply, suffix);
    assert.equal(reply.result.status, 'rejected');
  }
  const proposal = draft('打印结果');
  assert.ok('prints' in proposal);
  assert.deepEqual(proposal.prints, ['*(2, 2)']);
});

test('重印的省略宾语只决定打印范围，不能附加计算或授权再次生成', () => {
  for (const text of ['再打印一次', '请重新打印', 'print it again']) {
    assert.equal(printOnly(text), true);
    assert.equal(printScope(text), 'object');
  }
  const previous = '打印上次求秩用的矩阵';
  assert.equal(printOnly(previous), true);
  assert.equal(mayGenerate(previous, 'RANM'), false);
});
