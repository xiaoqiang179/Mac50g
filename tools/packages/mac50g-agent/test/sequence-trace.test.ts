import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { compactMessages } from '../src/context.js';
import type { ConversationLog } from '../src/conversation-log.js';
import type { ConversationMessage, LLMResponse } from '../src/providers/provider.js';
import { sequenceTrace } from '../src/sequence/trace.js';
import { answerText, countedFixture, operations } from './sequence-host.js';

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

test('Trace syntax and encoding rejections by model turn and distinguish the stop reason from the final error', async () => {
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

test('Trace pending and rejected approval separately without reusable grants and retain compatibility when tracing is off', async () => {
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
      assert.deepEqual(stages('approval')[0].generations, []);
      assert.equal(stages('approval')[0].preservedDepth, 1);
      assert.doesNotMatch(JSON.stringify(events), /local-only|permit|identity|revision|token/);
    }
  }
});

test('Distinguish lock errors from unavailable ROMs at baseline without exposing underlying error text', async () => {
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

test('Preserve requests across clarification and resume and trace original message indexes and summary positions', async () => {
  const { run, stages, log } = await setup();
  await run([call('ask_user', { question: '是否保留操作数？' })]);
  await run([call('resolve_turn', { action: 'continue' }), call('ask_user', { question: '需要打印吗？' })],
    { intent: '是的' });
  assert.equal(stages('task_context')[1].resolving, true);
  assert.equal(stages('finish')[0].reason, '是否保留操作数？');
  assert.equal(stages('finish')[0].reasonText, undefined);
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

test('Trace actual MCP calls, separate queuing from stable reads, and expose keys, before and after stacks, and six slots', async () => {
  const { run, stages, host, events } = await setup();
  const result = await run([submit, answerText('相加得到 4。')]);
  assert.equal(result.status, 'verified');
  assert.equal(stages('finish_task').length, 0);
  assert.equal(stages('finish').length, 1);
  assert.equal(stages('finish')[0].status, 'verified');
  assert.equal(result.answerDelivered, true);
  assert.equal(result.answer, '相加得到 4。');
  assert.equal('reasonText' in result, false);
  assert.deepEqual(events.filter(e => e.type === 'mcp_call').map(e => e.stage), host.log.map(s => s.name));
  assert.deepEqual(stages('press_keys').map(e => e.step), [1, 2, 3]);
  assert.deepEqual(stages('send').map(e => e.keys), host.press());
  assert.deepEqual(stages('receipt').map(e => e.accepted), host.press());
  assert.deepEqual(stages('verify').map(e => [e.status, e.inputSent, e.inputCountDelta]),
    [['ok', true, 2], ['ok', true, 1], ['ok', true, 1]]);
  assert.deepEqual(stages('verify')[1].after, stages('verify')[2].before);
  const after = stages('verify')[2].after as { display: { softkeys: string[] }; stack: { depth: number }; lcd: { type: string } };
  assert.equal(after.stack.depth, 2);
  assert.equal(after.lcd.type, 'image');
  assert.deepEqual(after.display.softkeys, ['EDIT', '', 'RCL', '', '', 'CLEAR']);
  assert.doesNotMatch(JSON.stringify(events), /local-only|sessionID|writeID|nibblesBase64|rawBase64|paperID|pixelsBase64|token/);
});

test('A lost print receipt leaves acceptance unknown and preserves new tape for verification without reprinting', async () => {
  const { run, stages, host, events } = await setup();
  host.frames[2] = host.raw(2, 7);
  host.frames.forEach(({ printer }, index) => {
    const lines = index < 2 ? ['private-paper'] : ['private-paper', '2'];
    const raw = Buffer.from(lines.join('\r\n') + '\r\n');
    Object.assign(printer, { bytes: raw.length, rawBase64: raw.toString('base64'), lineCount: lines.length, text: lines.join('\n') });
  });
  const serve = host.transport.handle;
  host.transport.handle = async (...args) => {
    const reply = await serve(...args);
    if (args[0] === 'press_keys' && host.count() === 2) throw Error('private-receipt');
    return reply;
  };
  const print = call('execute_sequence', { steps: [{ push: '2' }, { cmd: 'PR1' }] });
  const first = await run([print], { intent: '输入 2 到计算器并打印' });
  assert.equal(first.status, 'unknown');
  const verified = stages('verify')[1];
  assert.equal(verified.status, 'unknown');
  assert.equal(verified.inputSent, null);
  assert.equal(verified.accepted, null);
  assert.deepEqual(verified.printer, { available: true, text: '2', bytes: 3 });
  assert.equal(stages('press_keys')[1].status, 'error');
  assert.doesNotMatch(JSON.stringify(events), /private-receipt|private-paper/);
  const second = await run([answerText('已确认打印 2。')], { intent: '/resume' });
  assert.equal(second.status, 'verified');
  assert.equal(second.answerDelivered, true);
  assert.equal(second.prints, 1);
  assert.deepEqual(second.keys, []);
  assert.equal(stages('restore')[0].confirmedSteps, 2);
  assert.equal(stages('restore')[0].uncertain, true);
  assert.equal(host.count(), 2);
});

test('Detect identical reentry after approval and keep trace failures from changing execution', async () => {
  const { run, stages, host } = await setup();
  const rejected = await run([submit], {
    options: { maxIterations: 1 }, sequenceReview: { async confirm() { host.reenter(); return true; } },
  });
  assert.equal(rejected.status, 'rejected');
  assert.equal(stages('recheck')[0].deviceChanged, true);
  assert.equal(stages('recheck')[0].paperChanged, false);
  assert.equal(host.count(), 0);
  const ok = await setup();
  const result = await ok.run([submit, answerText('相加得到 4。')], {
    log: { ...ok.log, write(type, data) {
      if (type === 'sequence_stage' && data?.stage === 'approval' && data.operations) (data.operations as string[]).length = 0;
      if (type === 'device_step' || type === 'mcp_call') throw Error('调试记录失败');
    } },
    sequenceReview: { async confirm(proposal) {
      assert.deepEqual(proposal.operations, ['PUSH 2', 'DUP', '+']);
      return true;
    } },
  });
  assert.equal(result.status, 'verified');
  assert.deepEqual(ok.host.press(), [['two', 'enter'], ['enter'], ['add']]);
});

test('Lost receipts and failed cancellation keep acceptance unknown without copying the previous snapshot', async () => {
  const { run, stages, host } = await setup();
  const serve = host.transport.handle;
  host.transport.handle = async (...args) => {
    if (args[0] === 'press_keys' && host.count() === 1) throw Error('断线');
    if (args[0] === 'cancel' && host.count()) return { ok: false };
    return serve(...args);
  };
  const answer = await run([submit]);
  assert.equal(answer.status, 'unknown');
  const [first, second] = stages('verify');
  assert.deepEqual(first.after, second.before);
  assert.equal(second.after, null);
  assert.equal(second.inputSent, null);
  assert.equal(second.inputCountDelta, null);
  assert.deepEqual(second.printer, { available: false, text: null, bytes: null });
  assert.equal(host.count(), 1);
});
