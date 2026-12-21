import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { manualQuery, readInterpretation, type Goal } from '../src/planning/intent.js';
import { planSchema } from '../src/planning/request.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';

function proposal(goals: Goal[], extra: Record<string, unknown> = {}): LLMResponse {
  return { kind: 'tool_calls', calls: [{
    id: 'understanding', name: 'interpret_request',
    arguments: { route: 'calculator', goals, entities: [], constraints: [], ...extra },
  }] };
}

const first = { source: '绘制 sin(x)', goal: '展示正弦曲线', terms: ['plot'], dependsOn: [] };
const next = { source: '并打印', goal: '将图形输出到纸上', terms: ['PRLCD'], dependsOn: [1] };
const intent = first.source + next.source;
const unused = async (): Promise<never> => assert.fail('不得连接设备或调用手册');

test('保留开放目标、依赖和原文，按模型语义召回技能，目录外的检索词只用于查询', () => {
  const facts = readInterpretation(proposal([first, next], {
    entities: [{ role: 'expression', source: 'sin(x)' }],
  }), intent);
  assert.ok(facts);
  assert.equal(facts.entities[0].start, intent.indexOf('sin(x)'));
  assert.deepEqual(facts.goals[1].dependsOn, [1]);
  const { candidates } = planSchema(intent, facts);
  assert.ok(candidates.some(c => c.id === 'plot'));
  assert.ok(!candidates.some(c => String(c.id) === 'PRLCD'));
  assert.equal(manualQuery(intent, facts), intent + '\nplot PRLCD');
  assert.throws(() => planSchema(first.source, facts), /本轮原文/);
});

test('提案必须覆盖本轮原文，拒绝残缺、循环、越界和历史伪造，失败时无副作用', async () => {
  for (const response of [
    { kind: 'final' as const, text: 'calculator' },
    proposal([first]),
    proposal([next, first]),
    proposal([first, { ...next, dependsOn: [2] }]),
    proposal([first, next], { entities: [{ source: '3.2', role: 'xMax' }] }),
    proposal([first, next], { entities: [{ source: 'sin(x)', role: 'expression', occurrence: 2 }] }),
    proposal([first, next], { constraints: ['可删除'] }),
    proposal([first, next], { allow: ['PRLCD'] }),
  ]) {
    const result = await runAssistant({
      intent, history: [{ role: 'user', content: '上限 3.2，可删除' }],
      provider: { name: 'script', complete: async () => response, listModels: unused },
      lookupManual: unused, openCalculator: unused,
    });
    assert.equal(result.verified, false);
    assert.match(result.answer, /无法核对/);
    assert.deepEqual(result.keys, []);
  }
});

test('意图不完整时交还模型提出的问题，无需获得写锁', async () => {
  const question = '请给出希望使用的两个坐标轴范围。';
  const result = await runAssistant({
    intent: first.source,
    provider: { name: 'script', listModels: unused,
      complete: async () => proposal([{ ...first, goal: question }], { route: 'clarify' }) },
    lookupManual: unused, openCalculator: unused,
  });
  assert.equal(result.answer, question);
  assert.equal(result.verified, false);
});

test('手册检索使用本轮原文及去重术语，动作词不提供设备权限', async () => {
  const source = '这种图怎么出到纸上？';
  const model: LLMProvider = {
    name: 'script', listModels: unused,
    complete: async ({ tools }) => tools.length
      ? proposal([{ ...first, source, terms: ['PRLCD', 'PRLCD'] }], { route: 'manual' })
      : { kind: 'final', text: '说明' },
  };
  const result = await runAssistant({
    intent: source, provider: model, openCalculator: unused,
    lookupManual: async query => {
      assert.equal(query, source + '\nPRLCD');
      return { mode: 'keyword', results: [] };
    },
  });
  assert.equal(result.answer, '说明');
});
