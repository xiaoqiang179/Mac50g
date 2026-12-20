import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { entryKeys } from '../src/rpn-entry.js';

const unused = async (): Promise<never> => assert.fail('不许另行规划或替换目标');
const provider = { name: 'unused', listModels: unused, complete: unused };

async function compute(target: string, fault?: 'swap' | 'lost' | 'change' | 'preflight' | 'second' | 'mismatch') {
  const checkpoint = createCheckpoint();
  const commands: string[] = [];
  const matrix = { objectType: 'matrix', text: '[[1 2] [2 4]]', nibblesBase64: 'AQ==' };
  const rank = { objectType: 'integer', text: '1', nibblesBase64: 'Ag==' };
  const stack = [matrix, { objectType: 'integer', text: '73', nibblesBase64: 'Aw==' }];
  let printed = '';
  let locked = false;
  const mcp: MCPToolHandle = {
    close: async () => {},
    listTools: async () => ['get_status', 'read_display_text', 'read_stack', 'read_printer', 'press_keys']
      .map(name => ({ name })),
    async callTool(name, args) {
      if (name === 'lock_input') { locked = true; return { token: 'locked' } }
      if (name === 'unlock_input') { locked = false; return {} }
      if (name === 'cancel') return {};
      assert.ok(locked);
      if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, stackDepth: stack.length };
      if (name === 'read_display_text') return { available: true,
        text: "RAD DEC R= 'X'\n{HOME}\n1: " + stack[0].text + '\nF1: EDIT | F2: VIEW | F5: PURGE | F6: CLEAR' };
      if (name === 'read_stack') return { ...stack[Number(args.level) - 1], available: true, depth: stack.length };
      if (name === 'read_printer') return { available: fault !== 'preflight', text: printed,
        bytes: printed ? printed.split('\n').reduce((n, line) => n + line.length + 2, 0) : 0 };
      assert.equal(name, 'press_keys');
      assert.equal(args.token, 'locked');
      const keys = (args.keys as string[]).join(' ');
      const command = keys === 'enter' ? 'DUP' : ['RANK', 'SWAP', 'PR1'].find(c => entryKeys(c).join(' ') === keys);
      if (!command) assert.fail(keys);
      commands.push(command);
      if (command === 'DUP') stack.unshift(stack[0]);
      if (command === 'RANK') stack[0] = rank;
      if (command === 'SWAP' && fault !== 'swap') [stack[0], stack[1]] = [stack[1], stack[0]];
      if (command === 'PR1') {
        const second = !!printed;
        const value = stack[0] === matrix ? '[[ 1 2 ]\n [ 2 4 ]]' : stack[0].text;
        printed += (second ? '\n' : '') + (second && fault === 'mismatch' ? '9' : value);
        if (fault === 'lost' || second && fault === 'second') throw new Error('响应丢失');
        if (fault === 'change') stack[1] = { ...rank, nibblesBase64: 'BA==' };
      }
      return { accepted: args.keys };
    },
  };
  const result = await runAssistant({ provider, checkpoint, openCalculator: async () => mcp, lookupManual: unused,
    intent: '求栈顶矩阵的秩并打印' + target, options: { settleMs: 0 } });
  assert.equal(locked, false);
  return { result, commands, printed, checkpoint, stack: stack.map(s => s.text) };
}

test('同一输入打印原对象与打印结果使用不同的目标，结果始终在顶', async () => {
  const original = await compute('原矩阵');
  assert.ok(original.result.verified, original.result.answer);
  assert.match(original.result.answer, /矩阵的秩为 \*\*1\*\*/);
  assert.match(original.result.answer, /原矩阵保留在第 2 层/);
  assert.deepEqual(original.commands, ['DUP', 'RANK', 'SWAP', 'PR1', 'SWAP']);
  assert.deepEqual(original.stack, ['1', '[[1 2] [2 4]]', '73']);
  assert.deepEqual(original.checkpoint.objects().map(o => [o.id, o.sourceId, o.final]), [[1, undefined, false], [2, 1, true]]);
  const derived = await compute('结果');
  assert.ok(derived.result.verified, derived.result.answer);
  assert.deepEqual(derived.commands, ['RANK', 'PR1']);
  assert.deepEqual(derived.stack, ['1', '73']);
  assert.equal(derived.printed, '1');
  assert.deepEqual(original.checkpoint.operations().slice(-2), [
    { action: 'RANK', inputId: 1, resultId: 2 }, { action: 'PR1', inputId: 1 },
  ]);
  assert.deepEqual(derived.checkpoint.operations().at(-1), { action: 'PR1', inputId: 2 });
});

test('开始前纸带不可读、交换无效、打印回执不明或结果被替换时停止，不重试', async () => {
  for (const [fault, expected] of [
    ['preflight', []], ['swap', ['DUP', 'RANK', 'SWAP']],
    ['lost', ['DUP', 'RANK', 'SWAP', 'PR1']], ['change', ['DUP', 'RANK', 'SWAP', 'PR1']],
  ] as const) {
    const { result, commands, checkpoint } = await compute('原矩阵', fault);
    assert.deepEqual(commands, expected, result.answer);
    assert.equal(result.verified, false);
    assert.deepEqual(checkpoint.objects(), []);
    assert.deepEqual(checkpoint.operations(), []);
    if (fault !== 'preflight') assert.match(result.answer, /已读回 1/);
    if (fault === 'change') assert.match(result.answer, /已核实一份/);
    if (fault === 'lost') assert.match(result.answer, /打印未核实/);
  }
});

test('分项打印的顺序、纸带和对象编号一致，两次打印不新增计算结果', async () => {
  for (const reverse of [false, true]) {
    const h = await compute(reverse ? '结果和矩阵' : '原矩阵和秩');
    assert.ok(h.result.verified, h.result.answer);
    const paper = ['[[ 1 2 ]\n [ 2 4 ]]', '1'];
    assert.equal(h.printed, (reverse ? paper.reverse() : paper).join('\n'));
    assert.deepEqual(h.stack, ['1', '[[1 2] [2 4]]', '73']);
    assert.equal(h.checkpoint.objects().length, 2);
    assert.deepEqual(h.checkpoint.operations().slice(-2).map(o => o.inputId), reverse ? [2, 1] : [1, 2]);
    assert.deepEqual(h.checkpoint.snapshot().steps, ['stack', 'RANK', 'PR1', 'PR1']);
    assert.equal(h.checkpoint.snapshot().completed, 4);
  }
});

test('分项打印遇到首份回执丢失、第二份回执丢失或纸带不符就停止，不重复请求', async () => {
  for (const fault of ['lost', 'second', 'mismatch'] as const) {
    const h = await compute('原矩阵和秩', fault);
    assert.equal(h.result.verified, false);
    assert.equal(h.commands.filter(c => c === 'PR1').length, fault === 'lost' ? 1 : 2);
    assert.match(h.result.answer, fault === 'lost' ? /原对象打印未核实/ : /原对象打印已核实/);
    assert.match(h.result.answer, /计算结果打印未核实/);
    assert.equal(h.checkpoint.snapshot().completed, fault === 'lost' ? 2 : 3);
    assert.deepEqual(h.checkpoint.operations(), []);
  }
});
