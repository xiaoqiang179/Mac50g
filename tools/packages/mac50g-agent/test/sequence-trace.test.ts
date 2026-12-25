import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { compactMessages } from '../src/context.js';
import type { ConversationLog } from '../src/conversation-log.js';
import type { ConversationMessage, LLMResponse } from '../src/providers/provider.js';
import { sequenceTrace } from '../src/sequence/trace.js';
import { countedFixture, operations } from './sequence-host.js';

const call = (name: string, args: Record<string, unknown>, id = name): LLMResponse =>
  ({ kind: 'tool_calls', calls: [{ id, name, arguments: args }] });
const submit = call('execute_sequence', { steps: operations });

async function setup() {
  const host = await countedFixture();
  const checkpoint = createCheckpoint();
  const events: Record<string, unknown>[] = [];
  const log: ConversationLog = { file: '', runId: 'run', trace: true, async flush() {},
    write(type, data) {
      if (['agent_decision', 'sequence_stage', 'mcp_call', 'device_step'].includes(type)) events.push({ type, ...data });
    } };
  const run = (answers: LLMResponse[], extra: Partial<AssistantParams> = {}) => runAssistant({
    intent: '计算 2+2', checkpoint, log, sequenceReview: { async confirm() { return true; } },
    provider: { name: 'mock', async listModels() { return []; }, async complete() {
      const answer = answers.shift();
      assert.ok(answer);
      return answer;
    } },
    openCalculator: async () => host.context.mcp, ...extra,
  });
  return { host, run, events, log, stages: (name: string) => events.filter(e => e.stage === name) };
}

test('连续两次预检拒绝按模型轮次区分语法和编码，终止原因独立于最终错误', async () => {
  const { host, run, stages, events } = await setup();
  const answer = await run([
    call('execute_sequence', { steps: [{ push: "'RANM({10,10})'" }] }, 'one'),
    call('execute_sequence', { steps: [{ push: '{10,10}' }, { push: "'RANM'" }] }, 'two'),
  ], { intent: '生成 10×10 随机矩阵求秩并打印矩阵和秩' });
  assert.equal(answer.status, 'rejected');
  assert.deepEqual(stages('schema').map(e => [e.iteration, e.toolCallId, e.status, e.step]),
    [[1, 'one', 'rejected', 1], [2, 'two', 'ok', undefined]]);
  assert.deepEqual(stages('compile').map(e => [e.iteration, e.toolCallId, e.status, e.step]),
    [[2, 'two', 'rejected', 2]]);
  assert.deepEqual(stages('sequence_rejected').map(e => [e.status, e.stalled, e.reason]),
    [['retry', 1, 'retry_before_input'], ['rejected', 2, 'stalled']]);
  assert.equal(host.count(), 0);
  assert.ok(!events.some(e => e.stage === 'approval' || e.type === 'device_step'));
  assert.doesNotMatch(JSON.stringify(events), /local-only|sessionID|nibblesBase64|rawBase64|paperID|pixelsBase64/);
});

test('审批等待和拒绝分开记录，无可重用的授权对象，跟踪关闭仍保持旧日志兼容', async () => {
  for (const trace of [false, true]) {
    const { host, run, stages, log, events } = await setup();
    const result = await run([submit], { log: { ...log, trace }, sequenceReview: { async confirm() {
      if (trace) {
        assert.equal(stages('approval').at(-1)?.status, 'started');
        assert.equal(stages('baseline_unlock').at(-1)?.status, 'ok');
      }
      return false;
    } } });
    assert.equal(result.status, 'rejected');
    assert.equal(host.count(), 0);
    if (!trace) assert.deepEqual(events, []);
    else {
      assert.deepEqual(stages('approval').map(e => e.status), ['started', 'rejected']);
      assert.equal(typeof stages('approval')[1].durationMs, 'number');
      assert.deepEqual(stages('approval')[0].operations, ['PUSH 2', 'DUP', '+']);
      assert.doesNotMatch(JSON.stringify(events), /local-only|permit|identity|revision|token/);
    }
  }
});

test('锁异常和不可用的 ROM 在基线阶段即可区分，底层错误正文不进入事件', async () => {
  for (const failLock of [true, false]) {
    const { host, run, stages, events } = await setup();
    const call = host.transport.handle;
    host.transport.handle = async (name, args, signal) => {
      if (failLock && name === 'lock_input') throw Error('local-only');
      if (name === 'get_status') return { shutdown: true, romLoaded: true };
      return call(name, args, signal);
    };
    const answer = await run([submit]);
    assert.equal(answer.status, 'rejected');
    assert.equal(host.count(), 0);
    const stage = stages(failLock ? 'baseline_lock' : 'baseline_read').at(-1);
    assert.deepEqual(stage?.error, { code: failLock ? 'baseline_lock_failed' : 'device_unavailable' });
    assert.doesNotMatch(JSON.stringify(events), /local-only/);
  }
});

test('跨轮追问与续接保留原请求，消息压缩记录原序号以及新增摘要位置', async () => {
  const { run, stages, log } = await setup();
  await run([call('ask_user', { question: '是否保留操作数？' })]);
  await run([call('resolve_turn', { action: 'continue' }), call('ask_user', { question: '需要打印吗？' })],
    { intent: '是的' });
  assert.equal(stages('task_context')[1].resolving, true);
  assert.equal(stages('resolve_turn')[0].action, 'continue');
  assert.equal(stages('ask_user')[1].original, '计算 2+2\n是的');
  const history: ConversationMessage[] = [{ role: 'user', content: '保留原题' }];
  for (let n = 0; n < 8; n++) {
    const name = n === 0 ? 'execute_sequence' : 'read_calculator';
    history.push({ role: 'assistant', content: '', toolCalls: [{ name, id: String(n), arguments: {} }] },
      { role: 'tool_result', toolCallId: String(n), name, content: '不重复记录正文' });
  }
  sequenceTrace(log, 9)?.context(history, compactMessages(history, 1, createCheckpoint()));
  const [event] = stages('context_compression');
  assert.equal(event.beforeCount, 17);
  assert.equal(event.afterCount, 16);
  assert.deepEqual(event.replaced, [4, 5]);
  assert.deepEqual(event.summaries, [2]);
  assert.doesNotMatch(JSON.stringify(event), /不重复记录正文/);
});
