import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint, type Checkpoint } from '../src/checkpoint.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { resolveObjectPlan, resolveTurn } from '../src/object-plan.js';
import { sizeReply } from '../src/planning/matrix-literal.js';
import { readInterpretation } from '../src/planning/intent.js';
import { objectProposal } from '../src/planning/objects.js';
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

test('新会话中的孤立名词和代词可交给模型理解，但不能授权操作历史对象', async () => {
  for (const text of [
    'Which labels are printed above it?', 'Where is the cursor in the matrix editor?',
    'When does the list of repeat counts open?', 'Which norm uses the matrix entries?',
    'Which menu has it just selected?', 'Which setting controls the number of slices?',
    'Does a zero continue the loop or exit it?', 'Where is the object size table?',
  ]) {
    const manual = await turn(createCheckpoint(), text, [interpretation(text, 'manual')]);
    assert.match(manual.answer, /已暂停/, text);
    const mistaken = await turn(createCheckpoint(), text, [interpretation(text)]);
    assert.match(mistaken.answer, /没有发键/, text);
  }
  for (const text of ['把 #1 处理一下', 'print the matrix twice']) {
    assert.match((await turn(createCheckpoint(), text, [])).answer, /没有发键/, text);
  }
});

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

test('打断澄清、取消或混入额外操作不能继承前一请求', async () => {
  for (const [text, replies] of [
    ['取消', [call('resolve_request', { action: 'cancel' })]],
    ['/objects', []], ['查看对象 #1', []], ['不要打印这个矩阵', [call('resolve_request', { action: 'cancel' })]],
  ] satisfies [string, LLMResponse[]][]) {
    const checkpoint = createCheckpoint();
    await turn(checkpoint, original, [clarify]);
    const reply = await turn(checkpoint, text, replies);
    assert.deepEqual(reply.keys, []);
    assert.equal(checkpoint.pendingRequest(), undefined);
  }
});

test('暂停的模式不覆盖计算待办，用户仍可补充原任务', async () => {
  const checkpoint = createCheckpoint();
  await turn(checkpoint, original, [clarify]);
  const pending = checkpoint.pendingRequest();
  assert.ok(pending);
  for (const command of ['/tutor', '/tutor 暂停', '/manual ENTER']) {
    const result = await turn(checkpoint, command, []);
    assert.match(result.answer, /已暂停/);
    assert.deepEqual(checkpoint.pendingRequest(), pending);
  }
  for (const [text, route] of [['如何更换电池', 'manual'], ['请带我练习乘法', 'tutor']] as const) {
    const result = await turn(checkpoint, text, [
      call('resolve_request', { action: 'new' }), interpretation(text, route),
    ]);
    assert.match(result.answer, /已暂停/);
    assert.deepEqual(checkpoint.pendingRequest(), pending);
  }
  const continued = await turn(checkpoint, '3 阶', [size('3 阶'), plan(3, 3)], { openCalculator: async () => matrixHost() });
  assert.ok(continued.verified, continued.answer);
  assert.equal(checkpoint.pendingRequest(), undefined);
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

// 逐条给出独立的模型提案。测试的目标分段和参数不依赖生产解析逻辑。
function proposalFor(
  sources: string[], literal: string, input: Record<string, unknown>, command: string | undefined,
  targets: string[], original = sources.join(''),
) {
  const steps = [input, ...(command ? [{ action: command, source: 'previous' }] : []), { action: 'PR1', targets }];
  const reply = call('interpret_request', {
    route: 'calculator', goals: sources.map((source, i) => ({
      source, goal: '执行' + steps[i].action, terms: [steps[i].action],
      dependsOn: !i ? [] : i === sources.length - 1 ? targets.map(t => t === 'input' ? 1 : 2) : [1],
    })),
    entities: literal ? [{ role: input.action === 'matrix' ? 'value' : 'shape', source: literal, goal: 1 }] : [],
    constraints: [],
  });
  const facts = readInterpretation(reply, original);
  assert.ok(facts, original);
  return objectProposal(facts)?.validate(call('execute_plan', { steps }));
}

test('模型选择输入、动作和输出，前置动词与后置输入不改变执行依赖', () => {
  for (const [first, action, output, shape, rows, cols, command, targets] of [
    ['计算一个随机 10×10 矩阵的', 'rank', '并将这个矩阵打印到纸带上', '10×10', 10, 10, 'RANK', ['input']],
    ['生成一个 2x3 随机矩阵，', '再求它的秩', '，然后打印结果', '2x3', 2, 3, 'RANK', ['result']],
    ['求一个随机三阶方阵的', '行列式', '并打印行列式', '三阶', 3, 3, 'DET', ['result']],
    ['生成一个 4×4 随机整数矩阵', '', '，并将该矩阵打印到纸带', '4×4', 4, 4, undefined, ['input']],
    ['生成一个 3×3 随机矩阵，', '求秩', '并打印结果和原矩阵', '3×3', 3, 3, 'RANK', ['result', 'input']],
    ['请生成 2×3 随机矩阵供实验，', '测量线性无关的列数', '，打印原矩阵', '2×3', 2, 3, 'RANK', ['input']],
  ] as const) {
    const values = { action: 'RANM', rows, cols };
    const approved = proposalFor([first, action, output].filter(Boolean), shape, values, command, [...targets]);
    assert.ok(approved, first);
    assert.deepEqual([approved.input, approved.calculation, approved.print], [values, command, targets]);
  }
  const value = '[[1 2] [3 4]]';
  for (const [output, targets] of [['打印原矩阵', ['input']], ['打印转置结果、原矩阵', ['result', 'input']]] as const) {
    const approved = proposalFor([value, '转置', output], value, { action: 'matrix', value }, 'TRN', [...targets],
      '转置 ' + value + '，' + output);
    assert.deepEqual(approved?.print, targets);
  }
});

test('栈顶和已核实的旧对象使用相同的输入与结果选择规则', () => {
  const memory = createObjectMemory();
  memory.remember([], { available: true, depth: 1, objectType: 'integer', text: '42' });
  for (const [intent, source, action, print] of [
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

test('打印含歧义、额外动作、范围扩大、错类型或无效尺寸时不允许提前写入', () => {
  const create = { action: 'RANM', rows: 3, cols: 3 };
  for (const output of ['它', '结果和秩', '#8', '原矩阵两份', '行列式']) {
    assert.equal(proposalFor(['生成一个 3×3 随机矩阵，', '求秩', '并打印' + output],
      '3×3', create, 'RANK', ['result']), undefined);
  }
  assert.equal(proposalFor(['生成一个随机矩阵，', '求秩再清栈', '并打印结果'],
    '', create, 'RANK', ['result']), undefined);
  for (const extra of ['再清栈', '并写入 A', '再重置内存']) {
    assert.equal(proposalFor(['生成一个 3×3 随机矩阵，', '求秩' + extra, '并打印结果'],
      '3×3', create, 'RANK', ['result']), undefined);
  }
  assert.equal(proposalFor(['生成 3×4 随机矩阵，', '求行列式', '并打印结果'],
    '3×4', { ...create, cols: 4 }, 'DET', ['result']), undefined);
  assert.equal(proposalFor(['生成一个 11×3 随机矩阵，', '打印此矩阵'],
    '11×3', { ...create, rows: 11 }, undefined, ['input']), undefined);
  for (const text of ['转置栈顶矩阵，打印这个矩阵', '求栈顶矩阵的秩并将原矩阵打印到纸带上，再清栈']) {
    const bound = resolveObjectPlan(text, () => []);
    assert.ok(bound && 'answer' in bound, text);
    assert.match(bound.answer, /没有发键/);
  }
});

test('尺寸声明和打印授权独立核对，模型可以引用整题中明确属于输入的尺寸', () => {
  const output = '计算完成后打印这个矩阵和秩';
  for (const [dimension, quote] of [['矩阵 10*10', '10*10'], ['矩阵大小为10×10', '10×10'],
    ['尺寸 10行10列', '10行10列'], ['矩阵的尺寸是十阶', '十阶']]) {
    for (const parts of [['生成随机矩阵', '并计算 rank', output + '，' + dimension],
      [dimension + '，生成随机矩阵', '并计算 rank', output],
      ['生成随机矩阵', '并计算 rank，' + dimension, output]]) {
      const input = { action: 'RANM', rows: 10, cols: 10 };
      const approved = proposalFor(parts, quote, input, 'RANK', ['input', 'result'], parts.join('，'));
      assert.deepEqual(approved?.input, input, parts.join('，'));
      assert.deepEqual(approved?.print, ['input', 'result']);
    }
  }
});

test('同一份目标列表可作用于字面值、会话对象和栈，名称按本轮计算消歧', () => {
  const memory = createObjectMemory();
  memory.remember([], { available: true, objectType: 'integer', text: '42', depth: 1 });
  for (const [intent, action, order] of [
    ['求栈顶矩阵的行列式，并打印原矩阵与行列式', 'DET', ['input', 'result']],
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

test('输入或输出目标中夹带的计算也须覆盖，不得先打印不完整的结果', () => {
  const input = { action: 'RANM', rows: 3, cols: 3 };
  for (const [first, second, last] of [
    ['生成随机3×3矩阵并求秩', '，再求行列式', '，打印原矩阵和行列式'],
    ['生成随机3×3矩阵并转置', '，再求行列式', '，打印到纸带上，需要打印矩阵本身和行列式的结果'],
    ['生成随机3×3矩阵', '，求行列式', '，再求秩，打印原矩阵和结果'],
    ['生成随机3×3矩阵', '，求行列式', '，执行 TRN，打印原矩阵和结果'],
  ]) {
    assert.equal(proposalFor([first, second, last], '3×3', input, 'DET', ['input', 'result']), undefined);
  }
  assert.equal(proposalFor(['生成随机3×3矩阵，计算行列式', '，再求秩', '，打印原矩阵和秩'],
    '3×3', input, 'RANK', ['input', 'result']), undefined);
});
