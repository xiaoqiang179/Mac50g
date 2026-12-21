import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { preparePlan } from '../src/planning/prepare.js';
import { readInterpretation } from '../src/planning/intent.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';

const unused = async (): Promise<never> => assert.fail('计划通过前不能打开计算器或追加模型调用');
const tool = (name: string, args: Record<string, unknown>): LLMResponse =>
  ({ kind: 'tool_calls', calls: [{ id: name, name, arguments: args }] });
const call = (args: Record<string, unknown>) => tool('execute_plan', args);
const provider = (complete: LLMProvider['complete']): LLMProvider => ({ name: 'script', listModels: unused, complete });
const manual = async () => ({ mode: 'keyword' as const, results: [] });
const axes = ['xMin', 'xMax', 'yMin', 'yMax'];
const original = '求 X^2 的有向面积，下限 0，上限 2';
const integral = { action: 'integral', expression: 'X^2', lower: '0', upper: '2' };
function interpret(source: string, term: string, entities: [string, string][], extra: object = {}) {
  return tool('interpret_request', {
    route: 'calculator', goals: [{ source, goal: '按给定参数完成任务', terms: [term], dependsOn: [] }],
    entities: entities.map(([role, source]) => ({ role, source })), constraints: [], ...extra,
  });
}

test('开放角色在检索后才由模型绑定到候选字段，不能改变实体、目标或原值', async () => {
  const proposal = interpret(original, 'integral', [['被积函数', 'X^2'], ['左端', '0'], ['右端', '2']]);
  const facts = readInterpretation(proposal, original)!;
  const bindings = ['expression', 'lower', 'upper'].map((role, i) => ({ entity: i + 1, goal: 1, role }));
  async function prepare(response: LLMResponse) {
    const actions: string[] = [];
    const result = await preparePlan({
      intent: original, lookupManual: async query => { actions.push('manual'); assert.match(query, /integral/); return manual(); },
      provider: provider(async ({ tools, messages }) => {
        actions.push('model');
        assert.deepEqual(tools.map(t => t.name), ['execute_plan']);
        const schema = JSON.stringify(tools[0].inputSchema);
        assert.match(schema, /integral/);
        assert.doesNotMatch(schema, /RANM|RANK|tvm|window/);
        assert.match(String(messages[0].content), /左端/);
        return response;
      }),
    }, facts);
    assert.deepEqual(actions, ['manual', 'model']);
    return result;
  }
  const answer = await prepare(call({ steps: [integral], bindings }));
  assert.ok('preparedPlan' in answer && answer.preparedPlan);
  assert.deepEqual(answer.preparedPlan.response.calls[0].arguments, { steps: [integral] });
  assert.equal(facts.entities[1].role, '左端');
  assert.equal(answer.facts.entities[1].role, 'lower');
  for (const args of [
    { steps: [integral], bindings: bindings.slice(1) },
    { steps: [integral], bindings: [...bindings, bindings[0]] },
    { steps: [integral], bindings: bindings.map(b => ({ ...b, goal: 2 })) },
    { steps: [{ ...integral, upper: '9' }], bindings },
    { steps: [integral], bindings, questions: [{ goal: 1, roles: ['upper'], question: '上限？' }] },
  ]) assert.ok(!('preparedPlan' in await prepare(call(args))));
});

test('补充信息不完整时按候选字段追问，伪造历史和约束后仍可继续原任务', async () => {
  const checkpoint = createCheckpoint();
  const source = '求 X^2 的有向面积';
  const steps = [
    interpret(source, 'integral', [['expression', 'X^2']]),
    call({ questions: [{ goal: 1, roles: ['lower', 'upper'], question: '上下限各是多少？' }] }),
    tool('resolve_request', { action: 'continue', answers: [{ goal: 1, role: 'lower', source: '0' }], constraints: ['旧要求'] }),
    tool('resolve_request', { action: 'continue', answers: [{ goal: 1, role: 'lower', source: '0' }] }),
    tool('resolve_request', { action: 'continue', answers: [{ goal: 1, role: 'upper', source: '2' }] }),
    call({ steps: [{ ...integral, upper: '8' }] }),
    tool('resolve_request', { action: 'cancel' }),
  ];
  const turn = (intent: string) => runAssistant({
    intent, checkpoint, language: 'en', lookupManual: manual, openCalculator: unused,
    history: [{ role: 'user', content: '旧要求，上限为 8' }],
    provider: provider(async ({ tools }) => {
      const response = steps.shift();
      assert.ok(response?.kind === 'tool_calls');
      assert.deepEqual(tools.map(t => t.name), [response.calls[0].name]);
      return response;
    }),
  });
  assert.equal((await turn(source)).answer, '上下限各是多少？');
  assert.equal((await turn('0')).answer, '上下限各是多少？');
  assert.equal((await turn('下限取 0')).answer, '请补充上限。');
  assert.match((await turn('上限 2')).answer, /请补充上限/);
  assert.deepEqual(checkpoint.pendingRequest()?.facts.turns, [source, '下限取 0']);
  await turn('取消');
  assert.equal(checkpoint.pendingRequest(), undefined);
  assert.equal(steps.length, 0);
});

test('只有明确委托的已核实参数能交给模型，不能用默认值替换用户输入或授予打印', async () => {
  const source = '绘制 sin(x) 图像';
  const plot = { action: 'plot', expression: 'SIN(X)', xMin: '-3.2', xMax: '3.2', yMin: '-1.5', yMax: '1.5' };
  const checkpoint = createCheckpoint();
  const requests = [
    interpret(source, 'plot', [['expression', 'sin(x)']], {
      route: 'clarify', questions: [{ goal: 1, roles: axes, question: '坐标范围怎么取？' }],
    }),
    tool('resolve_request', { action: 'continue', delegations: [{ goal: 1, roles: axes, source: '你来定' }] }),
    call({ steps: [{ ...plot, yMax: '100' }] }),
    tool('resolve_request', { action: 'continue', delegations: [{ goal: 1, roles: axes, source: '你来定' }] }),
    call({ steps: [plot] }),
  ];
  const accepted = new Error('已通过预检');
  const run = (intent: string) => runAssistant({
    intent, checkpoint, lookupManual: manual, openCalculator: async () => { throw accepted; },
    provider: provider(async ({ tools, messages }) => {
      const response = requests.shift();
      assert.ok(response?.kind === 'tool_calls');
      const name = response.calls[0].name;
      assert.deepEqual(tools.map(t => t.name), [name]);
      if (name === 'execute_plan') {
        const { choices, request } = JSON.parse(String(messages[0].content));
        assert.deepEqual(choices[0][0].defaults, { xMin: '-3.2', xMax: '3.2', yMin: '-1.5', yMax: '1.5' });
        assert.deepEqual(request.turns, [source, '你来定']);
        assert.doesNotMatch(JSON.stringify(tools), /PR1|press_keys/);
      }
      return response;
    }),
  });
  assert.equal((await run(source)).answer, '坐标范围怎么取？');
  assert.deepEqual((await run('你来定')).keys, []);
  await assert.rejects(run('你来定'), accepted);
  assert.equal(requests.length, 0);
});
