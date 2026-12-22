import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { manualQuery, readInterpretation, requirements, type Goal } from '../src/planning/intent.js';
import { planSchema } from '../src/planning/request.js';
import type { LLMResponse } from '../src/providers/provider.js';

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

test('检索词可用于内部检索，暂停的模式即使带操作词和追问也不会成为设备待办', async () => {
  const source = '这种图怎么出到纸上？';
  for (const route of ['manual', 'tutor']) {
    const checkpoint = createCheckpoint();
    const response = proposal([{ ...first, source, terms: ['PRLCD', 'PRLCD'] }], {
      route, questions: [{ goal: 1, roles: ['target'], question: '打印哪个对象？' }],
    });
    const facts = readInterpretation(response, source);
    assert.ok(facts);
    assert.equal(manualQuery(source, facts), source + '\nPRLCD');
    const result = await runAssistant({
      intent: source, checkpoint, openCalculator: unused, lookupManual: unused,
      provider: { name: 'script', listModels: unused, complete: async () => response },
    });
    assert.match(result.answer, /已暂停/);
    assert.equal(result.toolCallCount, 0);
    assert.equal(checkpoint.pendingRequest(), undefined);
  }
});

test('多目标请求包含独立问答或跟练时，不提前执行其中的计算目标', async () => {
  for (const [route, source] of [['manual', '再解释绘图菜单的用法'], ['tutor', '再带我练习调整窗口']]) {
    const goals = [first, { source, goal: source, terms: ['PLOT'], dependsOn: [1] }];
    const checkpoint = createCheckpoint();
    const result = await runAssistant({
      intent: first.source + source, checkpoint, openCalculator: unused, lookupManual: unused,
      provider: { name: 'script', listModels: unused, complete: async () => proposal(goals, { route }) },
    });
    assert.match(result.answer, /已暂停/);
    assert.deepEqual(result.keys, []);
    assert.equal(checkpoint.pendingRequest(), undefined);
  }
});

test('绘图缺少窗口时逐项澄清，复合请求不能误打印当前栈顶或盲改已有函数', async () => {
  for (const goals of [[first], [first, next]]) {
    const result = await runAssistant({
      intent: goals.map(g => g.source).join(''),
      provider: { name: 'script', listModels: unused,
        complete: async () => proposal(goals, { entities: [{ role: 'expression', source: 'sin(x)' }] }) },
      lookupManual: unused, openCalculator: unused,
    });
    assert.match(result.answer, /横轴下限、横轴上限、纵轴下限、纵轴上限/);
    assert.equal(result.verified, false);
    assert.deepEqual(result.keys, []);
  }
});

test('复合目标在首次写入前核对顺序、依赖和数量，探索不会代替缺失目标', () => {
  const goals = [
    { source: '生成 2×2 随机矩阵', goal: '创建矩阵', terms: ['RANM'], dependsOn: [] },
    { source: '求它的秩', goal: '求秩', terms: ['RANK'], dependsOn: [1] },
  ];
  const original = goals.map(g => g.source).join('，');
  const facts = readInterpretation(proposal(goals), original)!;
  const { parse } = planSchema(original, facts);
  const create = { action: 'RANM', rows: 2, cols: 2 } as const;
  const rank = { action: 'RANK', source: 'previous' };
  const explore = { action: 'explore', query: '矩阵' };
  assert.deepEqual(parse({ steps: [create, rank] }), [create, rank]);
  assert.deepEqual(parse({ steps: [rank] }, [create]), [rank]);
  for (const steps of [[create], [create, explore], [rank, create], [create, { ...rank, source: 'stack' }]]) {
    assert.throws(() => parse({ steps }), /目标或依赖/);
  }
  const independent = readInterpretation(proposal([goals[0], { ...goals[1], dependsOn: [] }]), original)!;
  assert.throws(() => planSchema(original, independent).parse({ steps: [create, rank] }), /目标或依赖/);
});

test('先按模型目标召回，拒绝不完整计划和直接发键，旧栈值不能替代第二个目标', async () => {
  const goals = [
    { source: '生成 2×2 随机矩阵', goal: '创建矩阵', terms: ['RANM'], dependsOn: [] },
    { source: '再测线性无关的列数', goal: '求矩阵的秩', terms: ['RANK'], dependsOn: [1] },
  ];
  const original = goals.map(g => g.source).join('，');
  let round = 0;
  const result = await runAssistant({
    intent: original, options: { autoPrepare: false, settleMs: 0 },
    provider: { name: 'script', listModels: unused, async complete({ tools, messages }) {
      if (++round === 1) return proposal(goals);
      const schema = tools.find(t => t.name === 'execute_plan')?.inputSchema;
      assert.match(JSON.stringify(schema), /RANK/);
      assert.ok(!tools.some(t => ['press_keys', 'enter_rpn', 'enter_number', 'hold_key'].includes(t.name)));
      if (round === 2) {
        assert.match(String(messages.at(-1)?.content), /线性无关/);
        return { kind: 'tool_calls', calls: [
          { name: 'execute_plan', id: 'half', arguments: { steps: [{ action: 'RANM', rows: 2, cols: 2 }] } },
          { name: 'press_keys', id: 'raw', arguments: { keys: ['two'] } },
        ] };
      }
      return assert.fail('未通过预检时不得继续请求模型');
    } },
    lookupManual: async query => {
      assert.match(query, /RANM RANK/);
      return { mode: 'keyword', results: [] };
    },
    openCalculator: unused,
  });
  assert.equal(result.verified, false);
  assert.equal(round, 2);
  assert.match(result.answer, /目标或依赖/);
  assert.deepEqual(result.keys, []);
});

test('宽泛检索与必填角色分开，单字命中不要求读屏或打印画面的用户补窗口', () => {
  for (const source of ['打印当前画面', '读一下当前画面']) {
    const facts = readInterpretation(proposal([{ source, goal: source, terms: ['screen'], dependsOn: [] }]), source);
    assert.ok(facts);
    assert.equal(requirements(facts).planOnly, false);
    assert.deepEqual(requirements(facts).missing, []);
  }
  const source = '请画 sin(x)';
  const facts = readInterpretation(proposal([{ source, goal: '显示正弦函数曲线', terms: ['SIN'], dependsOn: [] }]), source);
  assert.ok(requirements(facts).planOnly);
  assert.ok(requirements(facts).roles.includes('xMin'));
});

test('模型检索词不能把明示的秩换成行列式，单步与多步都在执行前拒绝', () => {
  const create = { source: '生成 2×2 随机矩阵', goal: '新建矩阵', terms: ['RANM'], dependsOn: [] };
  const replace = { source: '求栈顶矩阵的秩', goal: '求秩', terms: ['DET'], dependsOn: [] };
  for (const multi of [false, true]) {
    const goals = multi ? [create, { ...replace, source: '求它的秩', dependsOn: [1] }] : [replace];
    const original = goals.map(g => g.source).join('，');
    const facts = readInterpretation(proposal(goals), original);
    assert.ok(facts);
    const { parse } = planSchema(original, facts);
    const proposed = (action: string) => ({ steps: [
      ...(multi ? [{ action: 'RANM', rows: 2, cols: 2 }] : []),
      { action, source: multi ? 'previous' : 'stack' },
    ] });
    assert.throws(() => parse(proposed('DET')), /目标或依赖/);
    assert.deepEqual(parse(proposed('RANK')), proposed('RANK').steps);
  }
});
