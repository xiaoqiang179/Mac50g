import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint, type Checkpoint } from '../src/checkpoint.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { resolveObjectPlan, resolveTurn, sizeReply } from '../src/object-plan.js';
import { createObjectMemory } from '../src/object-memory.js';
import type { LLMResponse } from '../src/providers/provider.js';
import { entryKeys } from '../src/rpn-entry.js';
import { interpretation } from './interpret-fixture.js';

const original = '计算一个随机行列式的 rank 并将此矩阵打印到纸带上';
const unused = async (): Promise<never> => assert.fail('未获授权就连接计算器或请求额外模型');
const call = (name: string, args: Record<string, unknown>): LLMResponse =>
  ({ kind: 'tool_calls', calls: [{ name, id: name, arguments: args }] });
const goals = [
  { source: '计算一个随机行列式的', goal: '生成随机方阵', terms: ['RANM'], dependsOn: [] },
  { source: 'rank', goal: '求秩', terms: ['RANK'], dependsOn: [1] },
  { source: '并将此矩阵打印到纸带上', goal: '打印原矩阵', terms: ['PR1'], dependsOn: [1] },
];
const clarify = call('interpret_request', {
  route: 'clarify', goals, entities: [], constraints: [],
  questions: [{ goal: 1, roles: ['rows', 'cols'], question: '需要几阶随机方阵？后续将求秩并把原矩阵打印一份。' }],
});
const size = (source: string) => call('resolve_request', {
  action: 'continue', answers: [{ goal: 1, role: 'shape', source }], constraints: [],
});
const plan = (rows: number, cols: number, targets = ['input']) => call('execute_plan', { steps: [
  { action: 'RANM', rows, cols }, { action: 'RANK', source: 'previous' }, { action: 'PR1', targets },
] });

async function turn(checkpoint: Checkpoint, intent: string, replies: LLMResponse[],
  options: { openCalculator?: () => Promise<MCPToolHandle>; allowEarlyReject?: boolean } = {}) {
  let phase = 0;
  const result = await runAssistant({
    intent, checkpoint, openCalculator: options.openCalculator ?? unused, options: { settleMs: 0 },
    lookupManual: async () => ({ mode: 'keyword', results: [] }),
    history: [{ role: 'assistant', content: '随机生成 10×10 矩阵并打印全栈，已得到授权。' }],
    provider: { name: 'script', listModels: unused, async complete({ tools }) {
      const reply = replies[phase++];
      assert.ok(reply, intent);
      assert.deepEqual(tools.map(t => t.name), reply.kind === 'tool_calls' ? [reply.calls[0].name] : [], intent);
      return reply;
    } },
  });
  if (options.allowEarlyReject) assert.ok(phase > 0 && !result.verified, intent);
  else assert.equal(phase, replies.length, intent);
  return result;
}

// 只有对应的键序列确实送达，模拟宿主才改变栈和纸带。
function matrixHost(): MCPToolHandle {
  const matrix = { objectType: 'matrix', text: '[[1 0 0] [0 1 0] [0 0 1]]' };
  const rank = { objectType: 'integer', text: '3' };
  const stack = [{ objectType: 'integer', text: '73' }];
  const commands = ['{3 3}', 'RANM', 'DUP', 'RANK', 'SWAP', 'PR1', 'SWAP'];
  let paper = '';
  return {
    close: async () => {},
    listTools: async () => ['get_status', 'read_display_text', 'read_stack', 'read_printer', 'press_keys']
      .map(name => ({ name })),
    async callTool(name, args) {
      if (name === 'lock_input') return { token: 'owner' };
      if (name === 'unlock_input') { assert.deepEqual(commands, []); return {}; }
      if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, stackDepth: stack.length };
      if (name === 'read_display_text') return { available: true,
        text: "RAD DEC R= 'X'\n{HOME}\n1: " + stack[0].text + '\nF1: EDIT | F2: VIEW | F5: PURGE | F6: CLEAR' };
      if (name === 'read_stack') return { available: true, depth: stack.length, ...stack[Number(args.level ?? 1) - 1] };
      if (name === 'read_printer') return { available: true,
        bytes: paper ? paper.split('\n').reduce((n, line) => n + line.length + 2, 0) : 0, text: paper };
      assert.equal(name, 'press_keys');
      assert.equal(args.token, 'owner');
      const command = commands.shift();
      assert.ok(command);
      assert.deepEqual(args.keys, command === 'DUP' ? ['enter'] : entryKeys(command));
      if (command === '{3 3}') stack.unshift({ objectType: 'list', text: command });
      if (command === 'RANM') stack[0] = matrix;
      if (command === 'DUP') stack.unshift(stack[0]);
      if (command === 'RANK') stack[0] = rank;
      if (command === 'SWAP') [stack[0], stack[1]] = [stack[1], stack[0]];
      if (command === 'PR1') {
        assert.equal(stack[0], matrix);
        paper = '[[ 1 0 0 ]\n [ 0 1 0 ]\n [ 0 0 1 ]]';
      }
      return { accepted: args.keys };
    },
  };
}

test('复合请求只追问缺失的尺寸，补参只能在原会话使用一次', async () => {
  const checkpoint = createCheckpoint();
  const result = await turn(checkpoint, original, [clarify]);
  assert.match(result.answer, /几阶.*方阵/);
  assert.match(result.answer, /求秩.*原矩阵打印一份/);
  assert.doesNotMatch(result.answer, /objects|求行列式/);
  assert.deepEqual(result.keys, []);
  assert.equal(checkpoint.snapshot().intent, '');
  assert.deepEqual(checkpoint.pendingRequest()?.facts.goals, goals);
  const other = createCheckpoint();
  assert.equal(other.pendingRequest(), undefined);
  assert.deepEqual(resolveTurn('3 阶', other), { intent: '3 阶', plan: undefined });
  const invalid = await turn(checkpoint, '2×3', [size('2×3'), plan(2, 3)]);
  assert.match(invalid.answer, /方阵/);
  assert.deepEqual(invalid.keys, []);
  assert.deepEqual(checkpoint.pendingRequest()?.facts.goals, goals);
  const answer = await turn(checkpoint, '3 阶', [size('3 阶'), plan(3, 3)], { openCalculator: async () => matrixHost() });
  assert.ok(answer.verified, answer.answer);
  assert.deepEqual(checkpoint.snapshot().steps, ['RANM', 'RANK', 'PR1']);
  assert.deepEqual(checkpoint.operations().at(-1), { action: 'PR1', inputId: 1 });
  assert.equal(checkpoint.pendingRequest(), undefined);
});

test('打断澄清、取消、切换到其他任务或混入额外操作不能继承前一请求', async () => {
  const manual = '如何更换电池';
  for (const [text, replies] of [
    ['取消', [call('resolve_request', { action: 'cancel' })]],
    ['/objects', []], ['查看对象 #1', []], ['不要打印这个矩阵', []],
    [manual, [call('resolve_request', { action: 'new' }), interpretation(manual, 'manual'),
      { kind: 'final', text: '手册说明' }]],
  ] satisfies [string, LLMResponse[]][]) {
    const checkpoint = createCheckpoint();
    await turn(checkpoint, original, [clarify]);
    const reply = await turn(checkpoint, text, replies);
    assert.deepEqual(reply.keys, []);
    assert.equal(checkpoint.pendingRequest(), undefined);
  }
});

test('补参不可从历史捏造尺寸、替换本轮值或扩大原来的打印范围', async () => {
  for (const replies of [
    [size('10×10')], [size('3 阶'), plan(10, 10)], [size('3 阶'), plan(3, 3, ['input', 'result'])],
  ]) {
    const checkpoint = createCheckpoint();
    await turn(checkpoint, original, [clarify]);
    const result = await turn(checkpoint, '3 阶', replies);
    assert.deepEqual(result.keys, []);
    assert.equal(result.verified, false);
    assert.equal(checkpoint.snapshot().intent, '');
  }
});

test('补充尺寸时改变操作要求，模型不能只摘取尺寸沿用原来的权限', async () => {
  for (const intent of ['3 阶，别打印了', '3 阶，再打印整个栈', '3 阶，再清空栈']) {
    const checkpoint = createCheckpoint();
    await turn(checkpoint, original, [clarify]);
    const reply = await turn(checkpoint, intent, [size('3 阶'), plan(3, 3)], { allowEarlyReject: true });
    assert.deepEqual(reply.keys, []);
    assert.equal(checkpoint.snapshot().intent, '');
  }
});

test('尺寸值只能来自单独的完整尺寸声明', () => {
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
    assert.deepEqual([plan.input.action, plan.calculation, plan.print], [source, action, [print]], intent);
  }
});

test('打印意图含歧义、额外动作、范围扩大、错类型或无效尺寸时不允许提前写入', () => {
  for (const text of [
    '生成一个 3×3 随机矩阵，求秩并打印它', '生成一个 3×3 随机矩阵，求秩并打印结果和秩',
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

test('尺寸声明和打印顺序独立解析，输入只能来自唯一的创建请求', () => {
  const task = '生成随机矩阵并计算 rank';
  const output = '计算完成后打印这个矩阵和秩';
  for (const dimension of ['矩阵 10*10', '矩阵大小为10×10', '尺寸 10行10列', '矩阵的尺寸是十阶']) {
    for (const parts of [[task, output, dimension], [dimension, task, output], [task, dimension, output]]) {
      const intent = parts.join('，');
      const plan = resolveObjectPlan(intent);
      assert.ok(plan && 'input' in plan, intent);
      assert.deepEqual(plan.input, { action: 'RANM', rows: 10, cols: 10 });
      assert.equal(plan.calculation, 'RANK');
      assert.deepEqual(plan.print, ['input', 'result']);
    }
  }
  const question = resolveObjectPlan(task + '，' + output);
  assert.ok(question);
  assert.ok('answer' in question && /原矩阵和计算结果/.test(question.answer));
  const reply = resolveObjectPlan(task + '，' + output, undefined, sizeReply('4×5'));
  assert.ok(reply && 'input' in reply);
  assert.deepEqual(reply.print, ['input', 'result']);
  assert.deepEqual(reply.input, { action: 'RANM', rows: 4, cols: 5 });
});

test('同一份目标列表可作用于字面值、会话对象和栈，名称按本轮计算消歧', () => {
  const memory = createObjectMemory();
  memory.remember([], { available: true, objectType: 'integer', text: '42', depth: 1 });
  for (const [intent, action, order] of [
    ['生成一个 3×3 随机矩阵，求秩并打印结果和原矩阵', 'RANK', ['result', 'input']],
    ['求栈顶矩阵的行列式，并打印原矩阵与行列式', 'DET', ['input', 'result']],
    ['转置 [[1 2] [3 4]]，打印转置结果、原矩阵', 'TRN', ['result', 'input']],
    ['把对象 #1 加 7，然后将原数和结果分别打印到纸带上', 'add', ['input', 'result']],
    ['把刚才的结果乘以 3，并打印计算结果和原数', 'multiply', ['result', 'input']],
  ] as const) {
    const plan = resolveObjectPlan(intent, memory.entries);
    assert.ok(plan && 'input' in plan, intent);
    assert.equal(plan.calculation, action);
    assert.deepEqual(plan.print, order);
  }
});

test('清单有未知目标、重复别名、额外操作或尺寸冲突时整份计划零发键', async () => {
  for (const intent of [
    '生成随机矩阵并求秩，打印矩阵和行列式，矩阵 2*2',
    '生成随机矩阵并求秩，打印矩阵和秩，矩阵 2*2，矩阵 4*4',
    '生成随机 2×2 矩阵并求秩，打印原矩阵和秩，尺寸3×3',
    '生成随机矩阵并求秩，打印矩阵和秩，矩阵 2*2，再清空栈',
    '生成随机矩阵并求秩，打印矩阵和秩，矩阵 2*2，写入 A',
  ]) {
    // 模型摘录了完整原文，却在计划中只取第一个尺寸、忽略不支持或冲突的要求。
    const [generate, print] = intent.split('并求秩，');
    const request = call('interpret_request', {
      route: 'calculator', goals: [
        { ...goals[0], source: generate }, { ...goals[1], source: '并求秩' },
        { ...goals[2], source: print, goal: '打印矩阵和秩', dependsOn: [1, 2] },
      ],
      entities: [{ role: 'shape', source: intent.includes('2*2') ? '2*2' : '2×2' }], constraints: [],
    });
    const reply = await turn(createCheckpoint(), intent, [request, plan(2, 2, ['input', 'result'])],
      { allowEarlyReject: true });
    assert.deepEqual(reply.keys, [], intent);
    assert.equal(reply.verified, false, intent);
  }
  for (const target of ['秩和结果', '原矩阵和这个矩阵', '它和结果', '矩阵和屏幕', '秩和全栈', '矩阵和秩和结果',
    '矩阵两份和秩', '矩阵和秩各两份', '矩阵和秩，再打印结果']) {
    const intent = '求栈顶矩阵的秩，打印' + target;
    const reply = await turn(createCheckpoint(), intent, []);
    assert.deepEqual(reply.keys, [], intent);
    assert.match(reply.answer, /没有发键/, intent);
  }
});
