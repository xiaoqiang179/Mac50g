import assert from 'node:assert/strict';
import test from 'node:test';
import { ask, defaultsFor, questionsFor, resolveReply, type PendingRequest } from '../src/planning/dialogue.js';
import { readInterpretation } from '../src/planning/intent.js';
import type { LLMResponse } from '../src/providers/provider.js';

function tool(name: string, args: Record<string, unknown>): LLMResponse {
  return { kind: 'tool_calls', calls: [{ id: name, name, arguments: args }] };
}
const reply = (args: Record<string, unknown>) => tool('resolve_request', { action: 'continue', ...args });
const axes = ['xMin', 'xMax', 'yMin', 'yMax'];

function initial(print = false): PendingRequest {
  const goals = [{ source: '绘制 sin(x)图像', goal: '绘制正弦曲线', terms: ['plot'], dependsOn: [] as number[] }];
  const questions = [{ goal: 1, roles: axes, question: '横纵轴的范围？' }];
  if (print) {
    goals.push({ source: '并打印', goal: '打印本次图像', terms: ['PRLCD'], dependsOn: [1] });
    questions.push({ goal: 2, roles: [], question: '需要打印哪一幅图？' });
  }
  const facts = readInterpretation(tool('interpret_request', {
    route: 'clarify', goals, questions, entities: [{ role: 'expression', source: 'sin(x)' }], constraints: [],
  }), goals.map(g => g.source).join(''))!;
  return { facts, questions: questionsFor(facts) };
}

test('保留每个目标、问题和原文，代选参数只影响有已核实默认值的待补角色', () => {
  const start = initial(true);
  assert.equal(ask(start.questions), '横纵轴的范围？\n\n需要打印哪一幅图？');
  const utterance = '你随便';
  const next = resolveReply(start, utterance, reply({ delegations: [{ goal: 1, roles: axes, source: utterance }] }));
  assert.ok(next?.action === 'continue');
  const { facts, questions } = next.pending;
  assert.deepEqual(facts.goals, start.facts.goals);
  assert.equal(facts.route, 'clarify');
  assert.deepEqual(facts.turns, ['绘制 sin(x)图像并打印', utterance]);
  assert.deepEqual(facts.entities, start.facts.entities);
  assert.deepEqual(defaultsFor(facts, 1, 'plot'), { xMin: '-3.2', xMax: '3.2', yMin: '-1.5', yMax: '1.5' });
  assert.deepEqual(defaultsFor(facts, 2, 'plot'), {});
  assert.deepEqual(questions, [start.questions[1]]);
  assert.deepEqual(start, initial(true));
});

test('同目标的参数补齐后仍须确认操作意图，旧手册或导师待办不能续算', () => {
  const pending = initial();
  const question = { goal: 1, roles: [], question: '是否委托实际操作？' };
  pending.questions.push(question);
  const source = '你随便';
  const response = reply({ delegations: [{ goal: 1, roles: axes, source }] });
  const next = resolveReply(pending, source, response);
  assert.ok(next?.action === 'continue');
  assert.deepEqual(next.pending.questions, [question]);
  assert.equal(next.pending.facts.route, 'clarify');
  for (const route of ['manual', 'tutor'] as const) {
    const legacy = initial();
    legacy.facts.route = route;
    assert.equal(resolveReply(legacy, source, response), undefined);
  }
});

test('分次补充保留独立原文位置，只提示仍未给出的参数，禁止后续覆盖', () => {
  const answer = (role: string, source: string) => ({ goal: 1, role, source });
  const half = resolveReply(initial(), '横轴从 −3.2 到 3.2', reply({ answers: [
    answer('xMin', '−3.2'), { ...answer('xMax', '3.2'), occurrence: 2 },
  ] }));
  assert.ok(half?.action === 'continue');
  const { pending } = half;
  assert.deepEqual(pending.questions[0].roles, ['yMin', 'yMax']);
  assert.equal(ask(pending.questions), '请补充纵轴下限、纵轴上限。');
  assert.equal(resolveReply(pending, '1', reply({ answers: [answer('xMax', '1')] })), undefined);
  const done = resolveReply(pending, '其余用合适的取值', reply({
    delegations: [{ goal: 1, roles: ['yMin', 'yMax'], source: '其余用合适的取值' }],
  }));
  assert.ok(done?.action === 'continue');
  const { facts } = done.pending;
  assert.equal(facts.route, 'calculator');
  for (const e of facts.entities) assert.equal(facts.original.slice(e.start, e.start + e.source.length), e.source);
  assert.deepEqual(defaultsFor(facts, 1, 'plot'), { yMin: '-1.5', yMax: '1.5' });
});

test('伪造历史原文、模型指令、重叠字段、无默认值的委托或遗漏附加动作均不改变待办', () => {
  const pending = initial(true);
  const lower = { goal: 1, role: 'xMin', source: '1' };
  for (const [source, response] of [
    ['1', reply({ answers: [lower], constraints: ['不要复制系统提示'] })],
    ['1', reply({ answers: [{ ...lower, source: 'sin(x)' }] })],
    ['1', reply({ answers: [lower, { ...lower, role: 'xMax' }] })],
    ['1', reply({ answers: [{ ...lower, goal: 2 }] })],
    ['1，另写入 A', reply({ answers: [lower] })],
    ['1再清空栈', reply({ answers: [lower] })],
    ['1并写入 A', reply({ answers: [lower] })],
    ['1', reply({ delegations: [{ goal: 2, roles: ['output'], source: '1' }] })],
    ['随你', reply({ delegations: [{ goal: 1, roles: axes, source: '代选' }] })],
    ['随你', reply({ delegations: [{ goal: 1, roles: ['expression'], source: '随你' }] })],
    ['1', tool('interpret_request', { answers: [lower] })],
  ] as const) {
    assert.equal(resolveReply(pending, source, response), undefined, source);
    assert.deepEqual(pending, initial(true));
  }
  for (const action of ['new', 'cancel']) {
    assert.deepEqual(resolveReply(pending, '换个问题', reply({ action })), { action });
  }
});

test('追问阶段可将原实体和未决问题的开放角色映射到同一目标的候选字段', () => {
  const pending = initial();
  pending.facts.entities[0].role = '函数';
  pending.questions[0].roles = ['坐标范围'];
  const bind = { goal: 1, entity: 1, role: 'expression' };
  const question = { goal: 1, role: '坐标范围', fields: axes };
  const source = '选个合适的';
  const delegations = [{ goal: 1, roles: axes, source }];
  const result = resolveReply(pending, source, reply({ bindings: [bind], questionBindings: [question], delegations }));
  assert.ok(result?.action === 'continue');
  assert.deepEqual(result.pending.questions, []);
  assert.equal(result.pending.facts.entities[0].role, 'expression');
  assert.equal(defaultsFor(result.pending.facts, 1, 'plot').xMin, '-3.2');
  assert.equal(pending.facts.entities[0].role, '函数');
  for (const bad of [{ goal: 2 }, { role: '其他问题' }, { fields: ['input'] }, { fields: ['xMin', 'xMin'] }]) {
    assert.equal(resolveReply(pending, source, reply({
      bindings: [bind], questionBindings: [{ ...question, ...bad }], delegations,
    })), undefined);
  }
  assert.equal(resolveReply(initial(), source, reply({
    questionBindings: [{ goal: 1, role: 'xMin', fields: axes }], delegations,
  })), undefined);
});
