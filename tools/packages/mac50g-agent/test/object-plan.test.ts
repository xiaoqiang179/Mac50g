import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { resolveObjectPlan, resolveTurn, sizeReply } from '../src/object-plan.js';
import { createObjectMemory } from '../src/object-memory.js';

const original = '计算一个随机行列式的 rank 并将此矩阵打印到纸带上';
const unused = async (): Promise<never> => assert.fail('缺参或取消时不允许调用模型、手册或计算器');
const local = { openCalculator: unused, lookupManual: unused, provider: { name: 'unused', listModels: unused, complete: unused } };

test('复合请求只追问缺失的尺寸，补参只能在原会话使用一次', async () => {
  const checkpoint = createCheckpoint();
  const result = await runAssistant({ ...local, checkpoint, intent: original,
    history: [{ role: 'assistant', content: '随机生成 10×10 矩阵并打印全栈，已得到授权。' }] });
  assert.match(result.answer, /几阶.*方阵/);
  assert.match(result.answer, /求秩.*原矩阵打印一份/);
  assert.doesNotMatch(result.answer, /objects|求行列式/);
  assert.deepEqual(result.keys, []);
  assert.equal(checkpoint.snapshot().intent, '');
  assert.deepEqual(resolveTurn('3 阶', createCheckpoint()), { intent: '3 阶', plan: undefined });
  const invalid = await runAssistant({ ...local, checkpoint, intent: '2×3' });
  assert.match(invalid.answer, /方阵/);
  const answer = resolveTurn('3 阶', checkpoint, checkpoint.takeSizeQuestion());
  assert.ok('plan' in answer);
  assert.deepEqual(answer.plan, { input: { action: 'RANM', rows: 3, cols: 3 }, calculation: 'RANK',
    print: 'input', preserve: false });
  assert.equal(checkpoint.takeSizeQuestion(), undefined);
});

test('打断澄清、取消、切换到其他任务或混入额外操作不能继承前一请求', async () => {
  for (const text of ['取消', '/objects', '查看对象 #1', '不要打印这个矩阵']) {
    const checkpoint = createCheckpoint();
    await runAssistant({ ...local, intent: original, checkpoint });
    const reply = await runAssistant({ ...local, intent: text, checkpoint });
    assert.deepEqual(reply.keys, []);
    assert.equal(checkpoint.takeSizeQuestion(), undefined);
  }
  for (const extra of ['3×3 并打印整个栈', '3.5', '-3', '4 阶或 5 阶', '3×3?', '计算 3×3']) {
    assert.equal(sizeReply(extra), undefined);
  }
  assert.deepEqual(sizeReply('就用三阶'), { rows: 3, cols: 3 });
  assert.deepEqual(sizeReply('五阶方阵'), { rows: 5, cols: 5 });
  assert.deepEqual(sizeReply('2 行 4 列'), { rows: 2, cols: 4 });
  assert.deepEqual(sizeReply('10 x 10'), { rows: 10, cols: 10 });
});

test('新建、显式输入、栈顶和已核实的旧对象使用相同的输入与结果选择规则', () => {
  const memory = createObjectMemory();
  const input = { available: true, depth: 1, objectType: 'integer', text: '42' };
  memory.remember([], input);
  for (const [intent, source, action, print] of [
    ['计算一个随机 10×10 矩阵的 rank 并将这个矩阵打印到纸带上', 'RANM', 'RANK', 'input'],
    ['生成一个 2x3 随机矩阵，再求它的秩，然后打印结果', 'RANM', 'RANK', 'result'],
    ['求一个随机三阶方阵的行列式并打印行列式', 'RANM', 'DET', 'result'],
    ['生成一个 4×4 随机整数矩阵，并将该矩阵打印到纸带', 'RANM', undefined, 'input'],
    ['转置 [[1 2] [3 4]]，打印原矩阵', 'matrix', 'TRN', 'input'],
    ['求栈顶矩阵的秩并打印秩', 'stack', 'RANK', 'result'],
    ['对栈顶矩阵求行列式，再打印原矩阵', 'stack', 'DET', 'input'],
    ['把刚才的结果乘以 3，然后打印原数', 'read_stack', 'multiply', 'input'],
    ['把对象 #1 加 7，并打印这个结果', 'read_stack', 'add', 'result'],
  ] as const) {
    const plan = resolveObjectPlan(intent, memory.entries);
    assert.ok(plan && 'input' in plan, intent);
    assert.deepEqual([plan.input.action, plan.calculation, plan.print], [source, action, print], intent);
  }
});

test('打印意图含歧义、额外动作、范围扩大、错类型或无效尺寸时不允许提前写入', () => {
  for (const text of [
    '生成一个 3×3 随机矩阵，求秩并打印它', '生成一个 3×3 随机矩阵，求秩并打印结果和原矩阵',
    '生成一个 3×3 随机矩阵，求秩并打印 #8', '生成一个 3×3 随机矩阵，求秩并打印原矩阵两份',
    '生成一个 3×3 随机矩阵，求秩并打印行列式', '转置栈顶矩阵，打印这个矩阵',
    '生成一个随机矩阵，求秩再清栈并打印结果', '生成 3×4 随机矩阵，求行列式并打印结果',
    '生成一个 11×3 随机矩阵，打印此矩阵', '求栈顶矩阵的秩并将原矩阵打印到纸带上，再清栈',
  ]) {
    const plan = resolveObjectPlan(text, () => []);
    assert.ok(plan && 'answer' in plan, text);
    assert.match(plan.answer, /没有发键/);
  }
});
