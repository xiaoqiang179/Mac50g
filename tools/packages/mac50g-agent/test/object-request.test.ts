import assert from 'node:assert/strict';
import test from 'node:test';
import { createObjectMemory } from '../src/object-memory.js';
import { resolveObjectRequest } from '../src/object-request.js';

const matrix = { available: true, depth: 1, objectType: 'matrix', formula: '[[1 2] [3 4]]' };
const answer = { available: true, depth: 1, objectType: 'integer', text: '2' };

function history() {
  const memory = createObjectMemory();
  memory.remember([{ action: 'matrix', output: matrix }, { action: 'RANK', output: answer }], answer);
  return memory;
}

test('操作和目标分别解析，可以回指不同类型、中间步骤或最终值', () => {
  const { entries } = history();
  for (const [text, action, id] of [
    ['打印这个数组', 'PR1', 1], ['打印对象 #1', 'PR1', 1], ['Print this matrix', 'PR1', 1],
    ['将此矩阵打印到纸带上', 'PR1', 1], ['打印该结果到纸带', 'PR1', 2],
    ['把刚才的矩阵打印出来', 'PR1', 1], ['把这个向量打印出来', undefined, undefined],
    ['把这次的结果打印出来', 'PR1', 2], ['只打印这个结果，别印整个栈。', 'PR1', 2],
    ['恢复原矩阵', 'recall', 1], ['取回 #2', 'recall', 2],
    ['用它求行列式，矩阵也留着。', 'DET', 1], ['转置上一个矩阵', 'TRN', 1],
    ['求这个矩阵的秩', 'RANK', 1], ['把刚才的结果乘以 3，就地替换。', 'multiply', 2],
    ['这个数加 7', 'add', 2], ['把这个结果平方', 'square', 2],
  ] as const) {
    const request = resolveObjectRequest(text, entries);
    assert.ok(request, text);
    if ('answer' in request) {
      assert.equal(action, undefined, text + ' ' + request.answer);
    } else {
      assert.equal(request.action, action, text);
      assert.equal(request.target.id, id);
    }
  }
});

test('同类对象不以尺寸或相似内容配对，有歧义时只列出候选编号', () => {
  const { entries, remember } = history();
  const other = { ...matrix, formula: '[[1 3] [2 4]]' };
  remember([{ action: 'matrix', output: matrix }, { action: 'TRN', output: other, fromPrevious: true }], other);
  const ambiguous = resolveObjectRequest('打印这个矩阵', entries);
  assert.ok(ambiguous && 'answer' in ambiguous);
  assert.match(ambiguous.answer, /#3、#4/);
  for (const [text, id] of [['打印原矩阵', 3], ['打印这个结果', 4], ['打印 #1', 1]] as const) {
    const request = resolveObjectRequest(text, entries);
    assert.ok(request && 'target' in request);
    assert.equal(request.target.id, id);
  }
});

test('历史描述中的动作和参数只用于核对对象，不能授权新建或者偷偷换成旧候选', () => {
  const { entries, remember } = history();
  const lookup = (intent: string) => {
    const request = resolveObjectRequest(intent, entries);
    assert.ok(request, intent + ' 应当在本地处理');
    return 'target' in request ? request.target.id : undefined;
  };
  assert.equal(lookup('打印刚才生成的 2×2 随机矩阵'), undefined);
  remember([{ action: 'RANM', output: matrix }, { action: 'RANK', output: answer, fromPrevious: true }], answer);
  for (const intent of ['打印刚才生成的 2×2 随机整数矩阵', '转置上一轮的 2 x 2 数组', 'Print the previous 2x2 random matrix']) {
    assert.equal(lookup(intent), 3, intent);
  }
  assert.equal(lookup('求刚才生成的 3×3 随机矩阵的秩'), undefined);
  assert.equal(lookup('打印 #3 和当前栈顶'), undefined);
  assert.equal(lookup('生成 2×2 随机矩阵，再打印 #3'), undefined);
  remember([{ action: 'RANM', output: matrix }, { action: 'RANM', output: matrix }], matrix);
  assert.equal(lookup('打印原矩阵'), undefined);
  assert.equal(lookup('打印这个随机矩阵'), undefined);
  remember([], { ...matrix, formula: '[[1]]' });
  assert.equal(lookup('打印刚才的 2×2 矩阵'), undefined);
});

test('拒绝过期、否定、歧义、问法、范围扩大和混合操作，不把生成任务误当历史请求', () => {
  const { entries } = history();
  for (const text of [
    '打印它', '打印 #77', '不要打印这个矩阵', '如何打印这个矩阵？', '打印这个矩阵和整个栈',
    '只读这个结果，不要打印', '打印这个矩阵两份', '打印它，再删除变量', '打印 #1 和 #2',
    '打印对象 #1，改成 #2', '如果可以就打印这个数组', '重新生成这个矩阵并打印',
  ]) {
    const request = resolveObjectRequest(text, entries);
    assert.ok(request && 'answer' in request, text);
  }
  assert.equal(resolveObjectRequest('生成一个 10×10 随机整数矩阵，再求它的秩。', entries), undefined);
  assert.equal(resolveObjectRequest('求栈顶这个矩阵的秩', entries), undefined);
  const missing = resolveObjectRequest('打印这个数组', () => []);
  assert.ok(missing && 'answer' in missing && missing.answer.includes('找不到'));
});

test('连续变换后的原对象沿来源编号查找，旧来源过期时不能改用变换结果', () => {
  const { remember, entries } = history();
  const transposed = { ...matrix, formula: '[[1 3] [2 4]]' };
  remember([{ action: 'TRN', output: transposed, sourceId: 1 }], transposed);
  remember([{ action: 'PR1', output: transposed, sourceId: 3 }], transposed);
  const request = resolveObjectRequest('恢复原矩阵', entries);
  assert.ok(request && 'target' in request);
  assert.equal(request.target.id, 1);
  for (let i = 0; i < 6; i++) remember([], answer);
  const expired = resolveObjectRequest('打印原矩阵', entries);
  assert.ok(expired && 'answer' in expired && expired.answer.includes('找不到'));
  const wrongTurn = resolveObjectRequest('打印上一轮的矩阵', entries);
  assert.ok(wrongTurn && 'answer' in wrongTurn && wrongTurn.answer.includes('找不到'));
});
