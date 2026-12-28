import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { AgentEvent } from '../src/events.js';
import { emptyHandbook } from '../src/handbook-content.js';
import { ModelError } from '../src/providers/models.js';
import type { LLMResponse, LLMProvider, ToolCall } from '../src/providers/provider.js';
import type { SequenceTrial } from '../src/sequence/dialogue.js';
import { answerText, fixture, operations } from './sequence-host.js';
import { idle } from './sequence-sample.js';

type Request = Parameters<LLMProvider['complete']>[0];
type Response = LLMResponse | ((request: Request) => LLMResponse);
const tool = (name: string, args: ToolCall['arguments'], id = name): LLMResponse => ({
  kind: 'tool_calls', calls: [{ name, arguments: args, id }], replay: { reasoningContent: 'opaque-signature' },
});
const submit = (steps: unknown[] = operations, id = 'submit') => tool('execute_sequence', { steps }, id);
const answer = answerText('相加得到 4。');
const ask = tool('ask_user', { question: '还缺一个输入值，请补充。' });
const pause = tool('pause_request', { reason: 'mixed' });
const read = tool('read_calculator', {});

async function setup() {
  const f = await fixture();
  const trial: SequenceTrial = { revision: 'test', ready: true,
    task: { permit: f.state.permit, goals: [{ cmd: '+', args: [{ input: 1 }, { input: 1 }] }] } };
  const checkpoint = createCheckpoint();
  const events: AgentEvent[] = [];
  const requests: Request[] = [];
  const queries: string[] = [];
  const openings: number[] = [];
  let locked = false;
  const serve = f.transport.handle;
  f.transport.handle = async (...args) => {
    const result = await serve(...args);
    if (args[0] === 'lock_input') locked = true;
    if (args[0] === 'unlock_input') locked = false;
    if (args[0] === 'get_status' && !locked) return { ...idle(1), inputLocked: false };
    return result;
  };
  const run = (answers: Response[], extra: Partial<AssistantParams> = {}) => runAssistant({
    intent: f.state.permit.intent, checkpoint, sequenceTrial: trial,
    options: { maxIterations: 5 }, onEvent: e => events.push(e),
    openCalculator: async () => { openings.push(requests.length); return f.context.mcp; },
    lookupHandbook: async query => {
      queries.push(query);
      return { ...emptyHandbook([]), parts: [{ type: 'text', text: '原文。不要照抄 99' },
        { type: 'image', mediaType: 'image/png', data: 'handbook-figure' }] };
    },
    provider: { name: 'script', async listModels() { return []; }, async complete(request) {
      assert.equal(locked, false, 'The input lock must be free during a model request');
      requests.push(request);
      const response = answers.shift();
      assert.ok(response, 'Unexpected model request');
      return typeof response === 'function' ? response(request) : response;
    } },
    ...extra,
  });
  return { f, trial, checkpoint, events, requests, queries, openings, run };
}

test('Two replies complete a direct calculation without a lookup or exposure of drafts and grants', async () => {
  const s = await setup();
  const result = await s.run([request => {
    request.callbacks?.onTextDelta?.('已经打印了 999');
    return submit();
  }, answer]);
  assert.equal(result.status, 'verified');
  assert.equal(result.answer, '相加得到 4。');
  assert.equal(result.answerDelivered, true);
  assert.equal(result.toolCallCount, 1);
  assert.deepEqual(result.values, ['4']);
  assert.equal(result.verified, true);
  assert.deepEqual(s.queries, []);
  assert.deepEqual(s.openings, [1]);
  assert.equal(s.requests.length, 2);
  assert.equal(s.requests[0].messages.length, 1);
  for (const request of s.requests) {
    assert.doesNotMatch(JSON.stringify(request), /"permit"|sessionID|rawBase64|nibblesBase64|local-only|interpret_request|execute_plan|press_keys/);
    assert.doesNotMatch(JSON.stringify(request.messages), /handbook-figure|不要照抄/);
    assert.doesNotMatch(JSON.stringify(request), /finish_task|finish_sandbox|requestSupplement/);
  }
  const [user, assistant, reply] = s.requests[1].messages;
  assert.deepEqual(user, s.requests[0].messages[0]);
  assert.ok(assistant.role === 'assistant' && assistant.replay?.reasoningContent === 'opaque-signature');
  assert.ok(reply.role === 'tool_result' && Array.isArray(reply.content));
  assert.deepEqual(reply.content.map(x => x.type), ['text', 'image']);
  assert.ok(!s.requests[1].tools.some(t => t.name === 'execute_sequence'));
  assert.ok(s.requests.every(r => !r.tools.some(t => t.name === 'read_recap')));
  assert.ok(s.events.every(e => !('text' in e)), 'Drafts must stay out of the UI stream');
  assert.doesNotMatch(JSON.stringify(s.events), /已经打印了 999|pngBase64|rawBase64|local-only/);
  assert.deepEqual(s.checkpoint.snapshot().keys, result.keys);
  assert.equal(s.checkpoint.snapshot().completed, 3);
  const count = s.f.log.length;
  const recap = await s.run([], { intent: '/recap' });
  assert.match(recap.answer, /two enter/);
  assert.equal(s.f.log.length, count);
  assert.equal(s.queries.length, 0);
});

test('Isolated read-only tasks expose no lock, old tape, or write tools even when asked to calculate', async () => {
  const s = await setup();
  s.trial.readOnly = true;
  const result = await s.run([read, answerText('栈顶是 7。')]);
  assert.equal(result.answer, '栈顶是 7。');
  assert.equal(result.status, 'readback');
  assert.equal(result.answerDelivered, true);
  assert.equal(result.verified, false);
  assert.equal(result.readBack, true);
  assert.equal(result.stack?.text, '7');
  assert.ok(s.requests.every(r => !r.tools.some(t => ['execute_sequence', 'read_recap'].includes(t.name))));
  assert.ok(s.f.log.every(c => ['get_status', 'read_stack_snapshot'].includes(c.name)));
  assert.doesNotMatch(JSON.stringify(s.requests), /rawBase64|paperID|local-only/);
  const count = s.openings.length;
  assert.equal((await s.run([submit()])).verified, false);
  assert.equal(s.openings.length, count);
});

test('Clarifications stay session-local, mixed requests preserve pending work, and controls bypass the old executor', async () => {
  const s = await setup();
  const trial = { ready: true, revision: 'question' };
  const r = await s.run([ask], { sequenceTrial: trial, intent: '求和' });
  assert.equal(r.status, 'awaiting_confirmation');
  const saved = s.checkpoint.sequenceQuestion();
  assert.equal(saved?.original, '求和');
  const paused = await s.run([pause], { intent: '另做计算再教我操作', sequenceTrial: trial });
  assert.equal(paused.verified, false);
  assert.deepEqual(s.checkpoint.sequenceQuestion(), saved);
  assert.ok(JSON.stringify(s.requests.at(-1)?.messages).includes('求和'));
  const permit = s.trial.task!.permit;
  permit.intent = '求和\n2';
  permit.inputs = [{ value: '2' }];
  const other = await s.run([submit()], { checkpoint: createCheckpoint(), intent: '2', history: [
    { role: 'user', content: '求和' },
  ] });
  assert.equal(other.verified, false);
  assert.equal(s.openings.length, 0);
  assert.equal((await s.run([submit(), answer], { intent: '2' })).verified, true);
  assert.equal(s.checkpoint.sequenceQuestion(), undefined);
  const calls = s.queries.length;
  for (const intent of ['/resume', '/manual', '/tutor', '停止', '/cancel']) await s.run([], { intent });
  assert.equal(s.openings.length, 1);
  assert.equal(s.queries.length, calls);
});

test('Truncation, blank replies, arbitrary tools and parallel calls cannot deliver an answer or send keys', async () => {
  for (const action of [
    answerText('   '), { kind: 'tool_calls' as const, calls: [] },
    (r: Request) => { r.callbacks!.onModelFinish!(true); return answerText('已打印。'); },
    tool('finish_task', { values: ['4'] }), tool('press_keys', { keys: ['one'] }), tool('execute_plan', {}), tool('read_recap', {}),
    { kind: 'tool_calls' as const, calls: [
      { id: '1', name: 'execute_sequence', arguments: { steps: operations } },
      { id: '2', name: 'pause_request', arguments: { reason: 'mixed' } },
    ] },
    (r: Request) => { r.callbacks!.onModelFinish!(true); return submit(); },
    () => { throw new ModelError('model_truncated'); },
    () => { throw Object.assign(Error('额度不足'), { reason: 'budget' }); },
  ]) {
    const s = await setup();
    const result = await s.run([action], { options: { maxIterations: 1 } });
    assert.notEqual(result.answerDelivered, true);
    assert.equal(result.verified, false);
    assert.doesNotMatch(result.answer, /已打印/);
    assert.equal(s.openings.length, 0);
    assert.deepEqual(s.f.log, []);
  }
});

test('Revise invalid commands without input and stop repeated errors without falling back to the old executor', async () => {
  const bad = (id: string) => submit([{ push: '2' }, { cmd: 'MISSING' }], id);
  const s = await setup();
  const result = await s.run([bad('a'), submit(), answer]);
  assert.ok(result.verified);
  assert.deepEqual(s.f.press(), [['two', 'enter'], ['enter'], ['add']]);
  const stuck = await setup();
  assert.equal((await stuck.run([bad('a'), bad('b')])).status, 'rejected');
  assert.deepEqual(stuck.f.press(), []);
  assert.equal(stuck.requests.length, 2);
});

test('A preset trial can submit the remaining steps directly without resending the original prefix', async () => {
  const s = await setup();
  const result = await s.run([submit(operations.slice(0, 2)), submit(operations.slice(2), 'fix'), answer]);
  assert.equal(result.status, 'verified');
  assert.equal(result.answerDelivered, true);
  assert.deepEqual(s.f.press(), [['two', 'enter'], ['enter'], ['add']]);
  assert.equal(s.requests.length, 3);
  assert.equal(s.checkpoint.snapshot().completed, 3);

  const replay = await setup();
  const duplicate = await replay.run([submit(), submit(operations, 'copy')]);
  assert.notEqual(duplicate.answerDelivered, true);
  assert.equal(replay.f.press().length, 3);
});

test('Prose cannot complete a partially executed trial or supply its missing steps', async () => {
  const s = await setup();
  const text = '我已完成相加，答案是 4。';
  const result = await s.run([submit(operations.slice(0, 2)), answerText(text)]);
  assert.equal(result.answer, text);
  assert.equal(result.answerDelivered, true);
  assert.equal(result.status, 'partial');
  assert.equal(result.verified, false);
  assert.equal(result.stack?.text, '2');
  assert.equal(s.checkpoint.snapshot().completed, 2);
  assert.notEqual(s.checkpoint.sequence.latest()?.verified, true);
  assert.deepEqual(s.f.press(), [['two', 'enter'], ['enter']]);
});

test('Budget limits, disabled device access, and cancellation retain the measured prefix without automatic model retries', async () => {
  const disabled = await setup();
  assert.ok((await disabled.run([submit()], { options: { deviceAccess: 'disabled' } })).deviceBlocked);
  assert.deepEqual(disabled.f.log, []);
  const partial = await setup();
  assert.equal((await partial.run([submit()], { options: { maxIterations: 1 } })).status, 'partial');
  assert.equal(partial.requests.length, 1);
  const stopped = await setup();
  const controller = new AbortController();
  await assert.rejects(stopped.run([submit(), () => { controller.abort(); return answer; }],
    { signal: controller.signal }), { reason: 'cancelled', keys: ['two', 'enter', 'enter', 'add'] });
  assert.equal(stopped.f.press().length, 3);
  const revoked = await setup();
  assert.equal((await revoked.run([() => { revoked.trial.revision = 'new'; return submit(); }])).verified, false);
  assert.equal(revoked.openings.length, 0);
});

test('Two rejected recoveries preserve verified stack and keys, and rejection before input keeps pending work', async () => {
  const bad = (id: string) => submit([{ cmd: 'BOGUS' }], id);
  const s = await setup();
  s.checkpoint.begin('上次任务');
  const question = { original: '输入', question: '输入什么？' };
  s.checkpoint.setSequenceQuestion(question);
  const rejected = await s.run([bad('a'), bad('b')]);
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.readBack, false);
  assert.deepEqual(s.checkpoint.sequenceQuestion(), question);
  assert.equal(s.checkpoint.snapshot().intent, '上次任务');
  assert.equal(s.checkpoint.sequenceUsed('test'), false);
  assert.ok(!s.requests[1].tools.some(t => t.name === 'finish_task'));
  const result = await s.run([submit(operations.slice(0, 2)), bad('a'), bad('b')]);
  assert.equal(result.status, 'partial');
  assert.equal(result.readBack, true);
  assert.equal(result.stack?.text, '2');
  assert.equal(result.keys.length, 3);
  assert.equal(s.checkpoint.snapshot().completed, 2);
  assert.ok(s.checkpoint.sequenceUsed('test'));
  assert.equal((await s.run([])).status, 'rejected');
  assert.equal(s.f.press().length, 2);
});

test('A lock or unlock failure yields one rejection and prevents reuse of unconfirmed state', async () => {
  for (const name of ['lock_input', 'unlock_input', 'read_stack_snapshot']) {
    const s = await setup();
    const serve = s.f.transport.handle;
    s.f.transport.handle = async (...args) => {
      if (args[0] === name) throw new Error('local-only');
      return serve(...args);
    };
    const result = await s.run([submit()]);
    assert.equal(result.status, 'rejected');
    assert.equal(result.readBack, false);
    assert.equal(s.requests.length, 1);
    assert.deepEqual(s.f.press(), []);
    assert.doesNotMatch(JSON.stringify(s.events), /local-only/);
    assert.equal(s.events.filter(e => e.type === 'tool_result' && e.name === 'execute_sequence').length, 1);
    assert.match(JSON.stringify(s.events), /baseline_unavailable/);
  }
});

test('Clarifications extend only one pending request and a revision change during lookup prevents device access', async () => {
  const s = await setup();
  const trial: SequenceTrial = { ready: true, revision: 'a' };
  await s.run([ask], { intent: '求和', sequenceTrial: trial });
  await s.run([ask], { intent: '重复相加', sequenceTrial: { ...trial, continuation: true } });
  assert.equal(s.checkpoint.sequenceQuestion()?.original, '求和\n重复相加');
  const permit = s.trial.task!.permit;
  permit.intent = '求和\n重复相加\n2';
  permit.inputs = [{ value: '2' }];
  assert.ok((await s.run([submit(), answer], { intent: '2' })).verified);
  await s.run([ask], { intent: '求和', sequenceTrial: trial });
  await s.run([ask], { intent: '改算平均数', sequenceTrial: trial });
  assert.equal(s.checkpoint.sequenceQuestion()?.original, '改算平均数');
  const changed = await setup();
  const result = await changed.run([tool('search_manual', { query: 'DUP' }), submit()], { lookupHandbook: async () => {
    changed.trial.revision = 'changed';
    return emptyHandbook([]);
  } });
  assert.ok(!result.verified);
  assert.equal(changed.requests.length, 1);
  assert.equal(changed.openings.length, 0);
});

test('Stop when a sequence restores the same dependencies without new side effects', async () => {
  const s = await setup();
  const f = s.f;
  f.frames.splice(3, 1, f.raw(2, 2, 7), f.raw(2, 2, 7));
  const result = await s.run([submit(operations.slice(0, 2)), submit([{ cmd: 'SWAP' }, { cmd: 'SWAP' }], 'cycle')]);
  assert.equal(result.status, 'partial');
  assert.equal(f.press().length, 4);
  assert.equal(s.requests.length, 2);
});


test('Stop alternating swaps at the first return to a previous state across recovery segments', async () => {
  const s = await setup();
  const f = s.f;
  const permit = s.trial.task!.permit;
  permit.intent = '输入 2 3';
  permit.inputs = [...permit.inputs, { value: '3' }];
  s.trial.task!.goals = [{ cmd: '+', args: [{ input: 1 }, { input: 2 }] }];
  f.frames.splice(2, 2, f.raw(3, 2, 7), f.raw(2, 3, 7), f.raw(3, 2, 7));
  const swap = [{ cmd: 'SWAP' }];
  const result = await s.run([submit([{ push: '2' }, { push: '3' }]), submit(swap, 'a'), submit(swap, 'b')]);
  assert.equal(result.status, 'partial');
  assert.equal(result.stack?.text, '3');
  assert.equal(f.press().length, 4);
  assert.equal(s.requests.length, 3);
});

test('Direct trials reject external providers and clear the stack only through local controls', async () => {
  const s = await setup();
  await assert.rejects(s.run([], { provider: {
    name: 'openai', listModels: async () => [], complete: async () => { throw Error('No model request expected'); },
  } }), /Sequence trials require a simulated model/);
  const result = await s.run([], { intent: '清空堆栈', options: { deviceAccess: 'disabled' } });
  assert.ok(result.deviceBlocked);
  assert.deepEqual(s.queries, []);
  assert.deepEqual(s.requests, []);
  assert.deepEqual(s.openings, []);
});
