import assert from 'node:assert/strict';
import test from 'node:test';
import { createExecution } from '../src/execution.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { missingActions } from '../src/planning/request.js';
import { entryKeys } from '../src/rpn-entry.js';
import { readBack } from '../src/verify.js';

const generate = { action: 'RANM', rows: 2, cols: 2 };
const rank = { action: 'RANK', source: 'previous' };
const matrix = '[[1 2] [2 4]]';

// 模型只能提议操作。只有对应的实际键序列到达后，模拟设备才更新读回对象。
async function scenario(intent: string) {
  const frames = [
    { depth: 1, objectType: 'integer', text: '73' },
    { depth: 2, objectType: 'list', formula: '{2 2}' },
    { depth: 2, objectType: 'matrix', formula: matrix },
    { depth: 2, objectType: 'integer', text: '1' },
  ];
  const commands = ['{2 2}', 'RANM', 'RANK'];
  let index = 0;
  const mcp: MCPToolHandle = {
    listTools: async () => ['get_status', 'read_stack', 'read_display_text', 'press_keys'].map(name => ({ name })),
    close: async () => {},
    async callTool(name, args) {
      const top = frames[index];
      if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, stackDepth: top.depth };
      if (name === 'read_stack') return { available: true, ...top };
      if (name === 'read_display_text') return {
        available: true,
        text: "RAD DEC R= 'X'\n{HOME}\n1: " + (top.text ?? top.formula) + '\nF1: EDIT | F2: VIEW | F5: PURGE | F6: CLEAR',
      };
      assert.equal(name, 'press_keys');
      assert.deepEqual(args.keys, entryKeys(commands[index++]));
      return { accepted: args.keys };
    },
  };
  const provider = { name: 'unused', listModels: async () => [], complete: async () => assert.fail() };
  const execution = createExecution({ intent, mcp, provider, options: { settleMs: 0 } }, await mcp.listTools(), []);
  return {
    run: (...steps: object[]) => execution.execute({ id: 'plan', name: 'execute_plan', arguments: { steps } }, index),
    assess: async (claim: string) => execution.assess(claim, await readBack(mcp, 0), 1),
  };
}

test('中间矩阵与模型声明一致仍不能证明求秩完成，后续计划可引用原对象', async () => {
  const task = await scenario('生成 2×2 随机矩阵，再求它的秩。');
  await task.run(generate);
  const partial = await task.assess(matrix);
  assert.equal(partial.verified, false);
  assert.equal(partial.status, 'readback');
  assert.match(partial.answer, /RANK/);
  await task.run(rank);
  assert.equal((await task.assess('秩为 1')).status, 'verified');
  assert.equal((await task.assess('秩为 2')).status, 'mismatch');
});

test('已确认秩值仍不能证明纸带输出，否定的打印要求不算待办', async () => {
  const print = await scenario('生成 2×2 随机矩阵并求秩，然后打印结果。');
  await print.run(generate, rank);
  const partial = await print.assess('秩为 1');
  assert.equal(partial.verified, false);
  assert.match(partial.answer, /PR1/);

  const only = await scenario('用 RPN 生成 2×2 随机矩阵，不要求秩，也不要打印。');
  await only.run(generate);
  assert.equal((await only.assess(matrix)).status, 'verified');
});

test('需要核实的矩阵操作来自原题，命令名子串不增加无关目标', () => {
  assert.deepEqual(missingActions('Determine the rank of the stack top matrix.', []), ['RANK']);
  assert.deepEqual(missingActions('计算一个随机 10x10 矩阵的秩', []), ['RANM', 'RANK']);
  assert.deepEqual(missingActions('对栈顶随机矩阵先转置，再计算行列式。', []), ['TRN', 'DET']);
});
