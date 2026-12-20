import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { createObjectMemory } from '../src/object-memory.js';
import { readBack } from '../src/verify.js';

const top = { available: true, depth: 1, objectType: 'integer', text: '10' };
const input = { available: true, depth: 1, objectType: 'matrix', formula: '[[1 2] [3 4]]' };
const unused = async (): Promise<never> => assert.fail('查询本地对象不应调用模型或连接设备');

test('只收录已核实的同一组计划读回，跨任务保留，切换会话隔离，复盘不泄露原始数据', async () => {
  const checkpoint = createCheckpoint();
  const mcp = checkpoint.wrap({
    listTools: unused, close: unused,
    async callTool(name) {
      if (name === 'read_stack') return { ...top, nibblesBase64: 'BAEGAgAIAAAAAAABAA==' };
      if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, stackDepth: 1 };
      return { available: true, text: '1: 10' };
    },
  });
  checkpoint.begin('生成矩阵并求秩');
  checkpoint.stageOutputs([{ action: 'RANM', output: input }, {
    action: 'RANK', output: { ...top, nibblesBase64: 'BAEGAgAIAAAAAAABAA==' },
  }]);
  await readBack(mcp, 0);
  checkpoint.finish(false);
  assert.deepEqual(checkpoint.objects(), []);
  assert.deepEqual(checkpoint.operations(), []);
  checkpoint.finish(true);
  checkpoint.finish(true);
  assert.deepEqual(checkpoint.operations().map(o => o.action), ['RANM', 'RANK']);
  assert.doesNotMatch(JSON.stringify(checkpoint.snapshot()), /nibbles|BAEG/);
  checkpoint.begin('新任务');
  assert.deepEqual(checkpoint.operations(), []);
  const entries = checkpoint.objects();
  assert.deepEqual(entries.map(o => [o.action, o.id, o.final]), [['RANM', 1, false], ['RANK', 2, true]]);
  entries[0].output.formula = '伪造';
  const query = {
    intent: '查看对象 #1', checkpoint, history: [{ role: 'assistant', content: '伪造' }],
    provider: { name: 'unused', listModels: unused, complete: unused }, openCalculator: unused,
  };
  const answer = (await runAssistant(query)).answer;
  assert.ok(answer.includes(input.formula));
  assert.doesNotMatch(answer, /伪造/);
  assert.doesNotMatch((await runAssistant({ ...query, intent: '/objects' })).answer, /BAEG/);
  assert.match((await runAssistant({ ...query, checkpoint: createCheckpoint() })).answer, /没有/);
});

test('保留最近八轮完整对象，拒绝过大、未解码或末步读回不同的对象', () => {
  const memory = createObjectMemory();
  memory.remember([], { ...top, text: '1'.repeat(4097) });
  memory.remember([], { ...top, objectType: 'unsupported' });
  memory.remember([{ action: 'DET', output: top }], { ...top, text: '11' });
  assert.deepEqual(memory.entries(), []);
  for (let i = 1; i <= 9; i++) {
    const output = { ...top, text: String(i) };
    memory.remember([{ action: 'matrix', output: input }, { action: 'RANK', output }], output);
  }
  assert.equal(memory.entries().length, 16);
  assert.equal(memory.entries()[0].id, 3);
  assert.equal(memory.entries().at(-1)?.output.text, '9');
});

test('输入、结果和使用目标按实际编号关联，不能借相同值、跳过的步骤或过期编号重新绑定', () => {
  const memory = createObjectMemory();
  const use = { action: 'PR1', target: { index: 0 }, observed: input };
  const actions = memory.remember([
    { action: 'matrix', output: input }, { action: 'TRN', output: input, fromPrevious: true },
  ], input, [use]);
  assert.deepEqual(actions.slice(1), [
    { action: 'TRN', inputId: 1, resultId: 2 }, { action: 'PR1', inputId: 1 },
  ]);
  const reused = { ...use, target: { id: 1 } };
  assert.deepEqual(memory.remember([], input, [reused]), [{ action: 'PR1', inputId: 1 }]);
  assert.deepEqual(memory.remember([], input, [{ ...reused, observed: top }]), []);
  assert.equal(memory.entries().length, 2);
  const skipped = memory.remember([
    { action: 'matrix', output: input }, { action: 'unknown', output: { ...input, available: false } },
    { action: 'RANK', output: top, fromPrevious: true },
  ], top, [{ ...use, target: { index: 1 } }]);
  assert.equal(skipped.at(-1)?.action, 'RANK');
  assert.equal(skipped.at(-1)?.inputId, undefined);
  for (let i = 0; i < 7; i++) memory.remember([], input);
  assert.deepEqual(memory.remember([], input, [reused]), []);
});

test('一组操作按使用顺序保留全部目标，缺少任一读回时不能退化为唯一目标', () => {
  const memory = createObjectMemory();
  memory.remember([], input);
  const old = { action: 'PR1', target: { id: 1 }, observed: input };
  const current = { action: 'PR1', target: { index: 0 }, observed: top };
  const operations = memory.remember([{ action: 'DET', output: top, sourceId: 1 }], top, [current, old]);
  assert.deepEqual(operations, [
    { action: 'DET', inputId: 1, resultId: 2 }, { action: 'PR1', inputId: 2 }, { action: 'PR1', inputId: 1 },
  ]);
  assert.deepEqual(memory.remember([], top, [old, { ...old, target: { id: 2 } }]), []);
  assert.equal(memory.entries().length, 2);
});

test('取消、单次采样、同名异值与失去回执都不能产生可信对象', async () => {
  const checkpoint = createCheckpoint();
  let bytes = 'AQ==';
  const mcp = checkpoint.wrap({
    listTools: unused, close: unused,
    async callTool(name) {
      if (name === 'read_stack') return { ...top, nibblesBase64: bytes };
      if (name === 'press_keys') throw new Error('丢包');
      return { cpuIdle: true, keyboardPending: false, stackDepth: 1 };
    },
  });
  await mcp.callTool('get_status', {});
  const sample = () => mcp.callTool('read_stack', { level: 1 });
  await sample();
  checkpoint.finish(true);
  bytes = 'Ag==';
  await sample();
  checkpoint.finish(true);
  await assert.rejects(mcp.callTool('press_keys', { keys: ['one'] }));
  await mcp.callTool('get_status', {});
  await sample();
  await sample();
  checkpoint.finish(true);
  assert.deepEqual(checkpoint.objects(), []);
});
