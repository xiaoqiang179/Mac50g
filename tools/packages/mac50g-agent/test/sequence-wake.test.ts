import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { LLMResponse } from '../src/providers/provider.js';
import type { SequenceProposal } from '../src/sequence/review.js';
import { readSequenceSnapshot } from '../src/sequence/readback.js';
import { answerText, countedFixture, operations } from './sequence-host.js';
import { idle } from './sequence-sample.js';

const call = (name: string, args: Record<string, unknown> = {}): LLMResponse => ({
  kind: 'tool_calls', calls: [{ id: name, name, arguments: args }],
});
const read = call('read_calculator');
const submit = call('execute_sequence', { steps: operations });
const answer = answerText('相加得到 4。');
const intent = '输入 2，再与自身相加';

async function setup() {
  const host = await countedFixture();
  const serve = host.transport.handle;
  const checkpoint = createCheckpoint();
  const reviews: SequenceProposal[] = [];
  const events: Record<string, unknown>[] = [];
  const state = {
    off: true, approve: true, locked: false, pending: false, dark: 0, loseReceipt: false,
    onReview() {}, onWake() {}, identities: host.initial.identities, batch: '',
  };
  host.transport.handle = async (name, args, signal) => {
    if (name === 'lock_input') {
      state.locked = true;
      // Simulate the worker still processing cancellation of earlier input immediately after locking.
      state.pending = state.off;
    }
    if (name === 'unlock_input') state.locked = false;
    if (name === 'get_status') {
      const status = { ...idle(host.frames[host.count()].depth), inputLocked: state.locked,
        shutdown: state.off || state.dark > 0, keyboardPending: state.pending || state.dark > 0 };
      state.pending = false;
      if (state.dark > 0) state.dark--;
      return status;
    }
    if (name === 'press_keys' && (args.keys as string[])[0] === 'on') {
      assert.equal(state.off && state.locked, true);
      assert.equal(args.sessionID, host.frames[0].sessionID);
      assert.equal(args.token, 'local-only');
      state.batch = String(args.writeID);
      state.off = false;
      state.dark = 1;
      state.onWake();
      if (state.loseReceipt) throw Error('lost');
      return { accepted: ['on'], rejected: [], cancelled: false };
    }
    const raw = await serve(name, args, signal);
    if (name !== 'read_stack_snapshot') return raw;
    const frame = raw as { inputRevision: number };
    if (state.off) return { ...frame, available: false, reason: 'shutdown', depth: null, levels: [],
      shutdownIdentities: state.identities, display: {} };
    if (!state.batch) return frame;
    return { ...frame, inputRevision: frame.inputRevision + 1, ...(!host.count() && { lastWriteID: state.batch }) };
  };
  const run = (answers: LLMResponse[], text = intent) => runAssistant({
    intent: text, checkpoint, options: { maxIterations: answers.length },
    log: { trace: true, file: '', runId: 'test', async flush() {}, write(type, data) {
      if (['tool_result', 'sequence_stage'].includes(type)) events.push({ type, ...data });
    } },
    provider: { name: 'script', async listModels() { return []; }, async complete() {
      assert.equal(state.locked, false);
      return answers.shift()!;
    } },
    sequenceReview: { async confirm(proposal) {
      assert.equal(state.locked, false);
      assert.deepEqual(host.press(), []);
      reviews.push(proposal);
      state.onReview();
      return state.approve;
    } },
    openCalculator: async () => host.context.mcp,
  });
  return { run, host, reviews, state, events, checkpoint };
}

test('A calculator off at startup or after reading needs one approval for ON with the old stack and step count preserved', async () => {
  for (const phase of ['off', 'read-off', 'after-read', 'on']) {
    const { run, host, reviews, state, events, checkpoint } = await setup();
    state.off = phase === 'off' || phase === 'read-off';
    if (phase === 'after-read') {
      const serve = host.transport.handle;
      host.transport.handle = async (...args) => {
        if (args[0] === 'lock_input' && !state.batch) state.off = true;
        return serve(...args);
      };
    }
    const result = await run(phase === 'off' ? [submit, answer] : [read, submit, answer]);
    assert.equal(result.status, 'verified', result.answer);
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0].wake, phase === 'on' ? undefined : true);
    assert.equal(reviews[0].preservedDepth, 1);
    assert.deepEqual(reviews[0].generations, []);
    assert.deepEqual(reviews[0].operations, ['PUSH 2', 'DUP', '+']);
    const batches = [...(phase === 'on' ? [] : [['on']]), ['two', 'enter'], ['enter'], ['add']];
    assert.deepEqual(host.press(), batches);
    assert.deepEqual(result.keys, batches.flat());
    const record = checkpoint.snapshot();
    assert.equal(record.completed, 3);
    assert.deepEqual(record.keys, result.keys);
    assert.equal(record.writes.at(-1)?.state, 'verified');
    assert.equal(checkpoint.sequence.latest()?.verified, true);
    assert.equal(state.locked, false);
    if (phase === 'read-off') {
      assert.deepEqual(events.find(e => e.name === 'read_calculator')?.result, { shutdown: true, stack: null, display: null });
    }
    assert.doesNotMatch(JSON.stringify(events), /shutdownIdentities|sessionID|local-only|writeID/);
    assert.equal((await run([submit], '/resume')).status, 'rejected');
    assert.deepEqual(host.press(), batches);
  }
});

test('Different wording about keeping power off shows the same wake proposal and refusal never wakes the calculator', async () => {
  for (const text of [intent, intent + '，不要开机', intent + '，不要把计算器打开', '只看结果']) {
    const { run, state, host, reviews } = await setup();
    // The stub always proposes a write. Wording alone must neither grant
    // permission nor alter the proposed action.
    state.approve = false;
    const result = await run([submit], text);
    assert.equal(result.status, 'rejected', text);
    assert.deepEqual(reviews.map(p => [p.intent, p.wake, p.preservedDepth, p.steps]), [[text, true, 1, operations]]);
    assert.deepEqual(host.press(), []);
    assert.equal(state.locked, false);
  }
});

test('An answer after power-off observation cannot establish an empty stack', async () => {
  const { run, host, reviews } = await setup();
  const result = await run([read, answerText('已关机。')], '看一下栈，关机就算了');
  assert.equal(result.answer, '已关机。');
  assert.equal(result.answerDelivered, true);
  assert.equal(result.verified, false);
  assert.equal(result.readBack, false);
  assert.equal(result.stack, undefined);
  assert.deepEqual(host.log.map(c => c.name), ['get_status']);
  assert.deepEqual(reviews, []);
});

test('Passive reads, invalid sequences, unauthorized old values, and incomplete power-off evidence skip approval and keys', async () => {
  for (const mode of ['read', 'raw', 'old', 'lost']) {
    const { run, state, host, reviews } = await setup();
    if (mode === 'lost') state.identities = [];
    const answer = mode === 'read' ? read : mode === 'raw' ? call('execute_sequence', { steps: [{ keys: ['on'] }] })
      : mode === 'old' ? call('execute_sequence', { steps: [{ cmd: 'DUP' }] }) : submit;
    const result = await run([answer], mode === 'read' ? '读一下当前栈，不要开机' : intent);
    assert.equal(result.status, 'rejected');
    if (mode === 'read') assert.deepEqual(host.log.map(c => c.name), ['get_status']);
    assert.deepEqual(reviews, []);
    assert.deepEqual(host.press(), []);
    assert.equal(state.locked, false);
  }
});

test('Refusal, early wake, identical reentry, or paper replacement prevents an extra ON', async () => {
  for (const mode of ['decline', 'awake', 'reenter', 'paper']) {
    const { run, state, host, reviews } = await setup();
    state.onReview = () => {
      if (mode === 'decline') state.approve = false;
      if (mode === 'awake') state.off = false;
      if (mode === 'reenter') host.reenter();
      if (mode === 'paper') host.frames[0].printer.paperID = 'other';
    };
    const result = await run([submit, answer]);
    assert.equal(result.status, 'rejected');
    assert.equal(reviews.length, 1);
    assert.deepEqual(host.press(), []);
    assert.equal(state.locked, false);
  }
});

test('Stop without replay on lost ON receipts, wrong attribution, changed objects or paper, or an unexpected mode', async () => {
  for (const mode of ['lost', 'batch', 'value', 'paper', 'mode']) {
    const { run, state, host, checkpoint, events } = await setup();
    state.onWake = () => {
      if (mode === 'lost') state.loseReceipt = true;
      if (mode === 'batch') state.batch = 'other';
      if (mode === 'value') host.frames[0] = host.raw(8);
      if (mode === 'paper') host.frames[0].printer.paperID = 'other';
      if (mode === 'mode') host.frames[0].display.text = host.frames[0].display.text.replace('DEC', 'HEX');
    };
    const result = await run([submit, answer]);
    assert.equal(result.status, mode === 'lost' || mode === 'batch' ? 'unknown' : 'partial', mode);
    const failure = events.find(e => e.name === 'execute_sequence')?.result as { error: { wake: string } };
    assert.equal(failure.error.wake, result.status === 'unknown' ? 'unknown' : 'sent', mode);
    assert.equal(result.toolCallCount, 1);
    if (mode === 'lost') assert.ok(events.some(e => e.stage === 'wake_send' && e.status === 'error'));
    assert.equal(checkpoint.sequence.latest(), undefined);
    assert.deepEqual(host.press(), [['on']]);
    assert.equal(state.locked, false);
  }
});

test('Wait read-only with a deadline while waking and abort immediately on power-off during normal execution', async () => {
  const calls: string[] = [];
  const mcp = { async callTool(name: string) { calls.push(name); return { ...idle(0), shutdown: true }; } };
  assert.equal((await readSequenceSnapshot(mcp)).issue, 'device_unavailable');
  assert.deepEqual(calls, ['get_status']);
  const waiting = await readSequenceSnapshot(mcp, { power: 'waking', intervalMs: 1, timeoutMs: 30 });
  assert.equal(waiting.issue, 'busy');
  assert.ok(calls.length >= 2 && calls.every(name => name === 'get_status'));
});
