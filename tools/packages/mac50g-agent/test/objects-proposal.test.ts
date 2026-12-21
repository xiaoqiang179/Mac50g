import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { readInterpretation } from '../src/planning/intent.js';
import { objectProposal } from '../src/planning/objects.js';
import type { LLMResponse } from '../src/providers/provider.js';

const intent = '生成一个 2x3 随机矩阵，再求它的秩，然后打印结果';
const goals = [
  { source: '生成一个 2x3 随机矩阵', goal: '生成随机矩阵', terms: ['RANM'], dependsOn: [] },
  { source: '再求它的秩', goal: '核对秩', terms: ['RANK'], dependsOn: [1] },
  { source: '然后打印结果', goal: '输出计算结果', terms: ['PR1'], dependsOn: [2] },
];

function interpret(route = 'calculator'): LLMResponse {
  return { kind: 'tool_calls', calls: [{
    name: 'interpret_request', id: 'intent',
    arguments: { route, goals, constraints: [], entities: [{ role: 'shape', source: '2x3' }] },
  }] };
}
const create = { action: 'RANM', rows: 2, cols: 3 };
const rank = { action: 'RANK', source: 'previous' };
const output = { action: 'PR1', targets: ['result'] };
const propose = (...steps: object[]): LLMResponse => ({ kind: 'tool_calls', calls: [
  { name: 'execute_plan', id: 'model', arguments: { steps } },
] });
const unused = async (): Promise<never> => assert.fail('核对通过前不能连接设备');

test('新对象计划只展示召回的定义，按模型选择的顺序引用输入和计算结果', () => {
  const facts = readInterpretation(interpret(), intent)!;
  const proposal = objectProposal(facts)!;
  assert.doesNotMatch(JSON.stringify(proposal.tool.inputSchema), /DET|lim"|plot|TRN/);
  const response = propose(create, rank, output);
  const approved = proposal.validate(response);
  assert.deepEqual(approved, { input: create, calculation: 'RANK', print: ['result'], preserve: false });
  const invalid = objectProposal({ ...facts, goals: [...goals.slice(0, 2), { ...goals[2], dependsOn: [1] }] });
  assert.equal(invalid?.validate(response), undefined);
});

test('本地能解析完整请求时仍让模型理解和提槽，拒绝擅改尺寸、遗漏计算及扩大打印范围', async () => {
  for (const response of [
    propose({ ...create, rows: 3 }, rank, output), propose(create, output),
    propose(create, rank, { ...output, targets: ['input'] }),
    propose(create, rank, { ...output, targets: ['result', 'input'] }),
    propose(create, rank, { ...output, targets: ['result', 'result'] }),
  ]) {
    const phases: string[] = [];
    const result = await runAssistant({
      intent, openCalculator: unused,
      lookupManual: async query => {
        phases.push('manual');
        assert.match(query, /RANM RANK PR1/);
        return { mode: 'keyword', results: [] };
      },
      provider: { name: 'script', listModels: unused, async complete({ tools }) {
        phases.push(...tools.map(t => t.name));
        return phases.length === 1 ? interpret() : response;
      } },
    });
    assert.deepEqual(phases, ['interpret_request', 'manual', 'execute_plan']);
    assert.deepEqual(result.keys, []);
    assert.equal(result.verified, false);
    assert.match(result.answer, /无法逐项核对/);
  }
});

test('本地能解析的矩阵指令也允许模型选择只读手册，绝不自动执行', async () => {
  const result = await runAssistant({
    intent, openCalculator: unused,
    lookupManual: async () => ({ mode: 'keyword', results: [] }),
    provider: { name: 'script', listModels: unused, async complete({ tools }) {
      return tools.length ? interpret('manual') : { kind: 'final', text: '仅解释步骤' };
    } },
  });
  assert.deepEqual(result.keys, []);
  assert.equal(result.answer, '仅解释步骤');
});

test('只读提问不因引用未绑定而丢掉手册路径，错误路由也拿不到设备', async () => {
  for (const route of ['manual', 'calculator'] as const) {
    const source = '如何打印这个矩阵？';
    let lookups = 0;
    const result = await runAssistant({
      intent: source, openCalculator: unused,
      lookupManual: async () => { lookups++; return { mode: 'keyword', results: [] }; },
      provider: { name: 'script', listModels: unused, async complete({ tools }) {
        if (!tools.length) return { kind: 'final', text: '说明打印步骤' };
        return { kind: 'tool_calls', calls: [{
          name: 'interpret_request', id: 'intent', arguments: {
            route, goals: [{ source, goal: '解释纸带输出', terms: ['PR1'], dependsOn: [] }],
            entities: [], constraints: [],
          },
        }] };
      } },
    });
    assert.equal(lookups, Number(route === 'manual'));
    assert.match(result.answer, route === 'manual' ? /说明打印步骤/ : /没有发键/);
    assert.deepEqual(result.keys, []);
  }
});
