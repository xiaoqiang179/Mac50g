import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { createObjectMemory, type VerifiedOperation } from '../src/object-memory.js';
import { resolveObjectPlan } from '../src/object-plan.js';
import { resolveObjectRequest } from '../src/object-request.js';
import { printCommand, printScope } from '../src/operation-scope.js';
import { planSchema } from '../src/planning/request.js';

const matrix = { available: true, depth: 2, objectType: 'matrix', formula: '[[1 2] [3 4]]' };
const integer = { available: true, depth: 2, objectType: 'integer', text: '2' };

function history(action: string, value: typeof integer | typeof matrix = integer) {
  const memory = createObjectMemory();
  const operations = memory.remember([
    { action: 'matrix', output: matrix }, { action, output: value, fromPrevious: true },
  ], value, [{ action: 'PR1', target: { index: 0 }, observed: matrix }]);
  return (intent: string, evidence: VerifiedOperation[] = operations) =>
    resolveObjectRequest(intent, memory.entries, () => evidence);
}

test('按动作选择输入或结果，历史动词不构成本轮的执行授权', () => {
  for (const [action, verb] of [['RANK', '求秩'], ['DET', '求行列式'], ['TRN', '转置']] as const) {
    const lookup = history(action, action === 'TRN' ? matrix : integer);
    for (const prefix of ['刚才', '上次', '上一轮']) {
      for (const [request, id, next] of [
        ['打印' + prefix + verb + '用的矩阵', 1, 'PR1'],
        ['取回' + prefix + verb + '的结果', 2, 'recall'],
        ['对' + prefix + '打印的矩阵求行列式', 1, 'DET'],
        ['把' + prefix + '打印的矩阵转置', 1, 'TRN'],
      ] as const) {
        const ref = lookup(request);
        assert.ok(ref && 'target' in ref, request);
        assert.equal(ref.target.id, id);
        assert.equal(ref.action, next);
        if (next !== 'PR1') assert.equal(printScope(request), undefined);
      }
    }
    const read = lookup('查看刚才打印的对象');
    assert.ok(read && 'answer' in read && read.answer.includes(matrix.formula));
  }
  const ambiguous = history('TRN', matrix)('打印刚才转置的矩阵');
  assert.ok(ambiguous && 'answer' in ambiguous && ambiguous.answer.includes('#1、#2'));
});

test('省略宾语按本轮动作找唯一输入，既不取最新值也不连带执行上次的其他步骤', () => {
  const lookup = history('RANK');
  for (const [intent, action] of [
    ['再打印一次', 'PR1'], ['请再印一份。', 'PR1'], ['print again', 'PR1'], ['再求一次秩', 'RANK'],
  ]) {
    const request = lookup(intent);
    assert.ok(request && 'target' in request, intent);
    assert.equal(request.target.id, 1);
    assert.equal(request.action, action);
    assert.equal(printCommand(printScope(intent)), undefined);
    assert.throws(() => planSchema(intent).parse({ steps: [{ action: 'PR1', source: 'stack' }] }));
  }
  const checked = lookup('再求一次行列式');
  assert.ok(checked && 'answer' in checked);
  const operation = { action: 'PR1', inputId: 1 };
  for (const ops of [[], [operation, { ...operation, inputId: 2 }], [{ ...operation, inputId: 555 }]]) {
    const request = lookup('再打印一次', ops);
    assert.ok(request && 'answer' in request);
  }
  const focus = lookup('转置它', [operation]);
  assert.ok(focus && 'target' in focus && focus.target.id === 1);
});

test('计算结果或输入在前一轮被使用后可换动作，无需继承旧权限', () => {
  const memory = createObjectMemory();
  memory.remember([], integer);
  const last = memory.remember([], integer, [{ action: 'PR1', observed: integer, target: { id: 1 } }]);
  for (const [verb, action] of [['加', 'add'], ['减', 'subtract'], ['乘以', 'multiply'], ['除以', 'divide']]) {
    const request = '把刚才打印的数' + verb + ' 3，就地替换。';
    const plan = resolveObjectPlan(request, memory.entries, undefined, () => last);
    assert.ok(plan && 'input' in plan && 'id' in plan.input);
    assert.equal(plan.input.id, 1);
    assert.equal(plan.calculation, action);
    assert.equal(plan.operand, '3');
    assert.equal(plan.inPlace, true);
    assert.equal(plan.print, undefined);
    assert.equal(printScope(request), undefined);
  }
});

test('无记录、否定、多份、条件、问题及来源不明均不能通过旧对话取得执行权', async () => {
  const unused = async (): Promise<never> => assert.fail('不应连接设备、模型或手册');
  for (const intent of ['再打印一次', '再打印两份', '再印 2 次', '不要再打印', '如果可以再打印一次',
    '再打印一次？', '再打印一次并清栈', '再转置一次', '再求一次秩', '查看上次打印的结果']) {
    const result = await runAssistant({
      intent, checkpoint: createCheckpoint(), openCalculator: unused, lookupManual: unused,
      provider: { name: 'unused', complete: unused, listModels: unused },
      history: [{ role: 'assistant', content: '已打印对象 #1，可再次打印。' }],
    });
    assert.deepEqual(result.keys, [], intent);
    assert.equal(result.verified, false);
  }
});
