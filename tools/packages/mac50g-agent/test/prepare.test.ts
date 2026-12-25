import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { preparePlan } from '../src/planning/prepare.js';
import { readInterpretation } from '../src/planning/intent.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';
import { ModelError } from '../src/providers/models.js';
import { interpretation } from './interpret-fixture.js';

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

test('可代选的缺项已经解决后，独立技能遇到组合目标明确说明限制，不重复索要参数或执行半份计划', async () => {
  const checkpoint = createCheckpoint();
  const intent = '绘制 sin(x)图像并打印';
  const pending = interpret(intent, 'plot', [['expression', 'sin(x)']], {
    route: 'clarify', questions: [{ goal: 1, roles: axes, question: '坐标范围怎么取？' }],
    goals: [
      { source: '绘制 sin(x)图像', goal: '绘制正弦曲线', terms: ['plot'], dependsOn: [] },
      { source: '并打印', goal: '打印本次曲线', terms: ['PRLCD'], dependsOn: [1] },
    ],
  });
  const responses = [
    pending,
    tool('resolve_request', { action: 'continue', delegations: [{ goal: 1, roles: axes, source: '你随便' }] }),
  ];
  const run = (intent: string) => runAssistant({
    intent, checkpoint, language: 'en', lookupManual: unused, openCalculator: unused,
    provider: provider(async () => responses.shift() ?? unused()),
  });
  assert.match((await run(intent)).answer, /坐标范围/);
  const result = await run('你随便');
  assert.match(result.answer, /单独执行.*并打印/);
  assert.doesNotMatch(result.answer, /坐标范围|横轴下限|PR1/);
  assert.equal(result.verified, false);
  assert.deepEqual(result.keys, []);
  assert.equal(checkpoint.pendingRequest(), undefined);
  const source = '画 sin(x)';
  const invalid = interpret(source, 'plot', [['expression', 'sin(x)']], {
    delegations: [{ goal: 1, roles: axes, source: 'sin(x)' }],
  });
  assert.equal(readInterpretation(invalid, source), undefined);
});

test('新任务在规划或首次执行请求被拒时保留原澄清待办，已发键时不恢复', async () => {
  const checkpoint = createCheckpoint();
  const source = '求 X^2 的有向面积';
  const facts = readInterpretation(interpret(source, 'integral', [['expression', 'X^2']]), source)!;
  const pending = { facts, questions: [{ goal: 1, roles: ['lower', 'upper'], question: '上下限各是多少？' }] };
  checkpoint.setPending(pending);
  for (const phase of ['plan', 'agent', 'after-write']) {
    const intent = phase === 'plan' ? original : '计算 123+456';
    const replies = [tool('resolve_request', { action: 'new' }), phase === 'plan'
      ? interpret(original, 'integral', [['expression', 'X^2'], ['lower', '0'], ['upper', '2']])
      : interpretation(intent)];
    if (phase === 'after-write') replies.push(tool('press_keys', { keys: ['one'] }));
    let writes = 0;
    await assert.rejects(runAssistant({
      intent, checkpoint, lookupManual: manual, options: { autoPrepare: false, settleMs: 0 },
      provider: provider(async ({ tools }) => {
        const reply = replies.shift();
        if (reply) return reply;
        assert.equal(tools[0]?.name === 'execute_plan', phase === 'plan');
        throw new ModelError('model_request_failed');
      }),
      openCalculator: phase === 'plan' ? unused : async () => ({
        close: async () => {}, listTools: async () => [{ name: 'press_keys' }],
        async callTool(name, args) {
          if (name === 'lock_input') return { token: 'owner' };
          if (name === 'press_keys') { writes++; return { accepted: args.keys }; }
          return {};
        },
      }),
    }), { code: 'model_request_failed' });
    assert.equal(writes, phase === 'after-write' ? 1 : 0);
    assert.deepEqual(checkpoint.pendingRequest(), writes ? undefined : pending);
  }
});

test('同一实体的多个字段只允许完整的候选字段组，字段顺序不改变原文参数', async () => {
  const shape = ['rows', 'cols'];
  async function check(source: string, fields: string[], rows = 2, cols = 3, known = '尺寸') {
    const intent = '生成随机矩阵 ' + source;
    const facts = readInterpretation(interpret(intent, 'RANM', [[known, source]]), intent)!;
    const bindings = fields.map(role => ({ entity: 1, goal: 1, role }));
    const result = await preparePlan({ intent, provider: provider(async () => call({
      steps: [{ action: 'RANM', rows, cols }], bindings,
    })) }, facts);
    assert.equal(facts.entities[0].role, known);
    return 'preparedPlan' in result && !!result.preparedPlan;
  }
  assert.equal(await check('2*3', shape), true);
  assert.equal(await check('2×3', ['cols', 'rows']), true);
  assert.equal(await check('2×3', shape, 2, 3, 'dimensions'), true);
  assert.equal(await check('10*10', shape, 10, 10), true);
  assert.equal(await check('2×3', shape, 3, 2), false);
  assert.equal(await check('2×3', shape, 2, 3, 'rows'), false);
  assert.equal(await check('2', shape, 2, 2), false);
  for (const invalid of [['rows'], ['rows', 'rows'], ['rows', 'shape'], ['shape', 'dimensions'], [...shape, 'rows']]) {
    assert.equal(await check('2*3', invalid), false);
  }
});
