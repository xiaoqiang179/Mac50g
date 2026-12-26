import assert from 'node:assert/strict';
import test from 'node:test';
import { sequenceDelivery } from '../src/sequence/delivery.js';
import { SequenceReplay, type SequenceExecutor } from '../src/sequence/replay.js';
import { sequenceReplySchema } from '../src/sequence/result.js';

const first = { push: '12' };
const second = { keys: ['three', 'add'] };
const input = { steps: [first, second] };
const level = (value: string) => ({ depth: 1, levels: [{ level: 1, type: 'integer', value }] });
const confirmed = { step: 1, op: first, stack: level('12') };
const attempted = { step: 2, op: second, stack: null };
const result = {
  status: 'completed', executed: 2, total: 2,
  steps: [confirmed, { ...attempted, stack: level('15') }], stack: level('15'),
  display: { text: '1: 15', softkeys: ['', '', '', '', '', ''] },
  printer: { available: true, bytes: 0, text: '' },
};
const completed = { input, reply: { result, lcd: null } };
const lost = {
  status: 'unknown', executed: 1, total: 2, steps: [confirmed, attempted],
  stack: null, display: null, printer: null,
  error: { code: 'no_receipt', step: 2, inputSent: null, message: '未收到回执' },
};

test('Final-step preflight failure preserves the valid prefix and hides untrusted fields', async () => {
  const executor: SequenceExecutor = new SequenceReplay([completed]);
  const invalid = { steps: [first, { push: '[[1 2][3]]' }] };
  const rejected = await executor.execute(invalid);
  assert.deepEqual(sequenceReplySchema.parse(rejected), rejected);
  const r = rejected.result;
  assert.equal(r.status, 'rejected');
  assert.deepEqual([r.total, r.error.step, r.error.inputSent, r.executed, r.steps], [2, 2, false, 0, []]);
  assert.deepEqual([r.stack, r.display, r.printer, rejected.lcd], [null, null, null, null]);
  for (const steps of [[], Array(25).fill(first)]) {
    const bad = await executor.execute({ steps });
    assert.equal(bad.result.status, 'rejected');
    assert.equal(bad.result.total, steps.length);
    sequenceReplySchema.parse(bad);
  }
  const privateInput = { ...input, 'secret-field': 'secret-data' };
  const event = sequenceDelivery('U', privateInput, await executor.execute(privateInput));
  assert.doesNotMatch(JSON.stringify(event), /secret/);
  assert.deepEqual((await executor.execute(input)).result, result);
});

test('Replay samples must match all submitted steps with unchanged key order, exact precision, and single use', async () => {
  const changed = { steps: [{ push: '12.' }, second] };
  assert.throws(() => new SequenceReplay([{ ...completed, input: changed }]));
  const copy = structuredClone(completed);
  const replay = new SequenceReplay([copy]);
  copy.reply.result.stack.levels[0].value = '99';
  for (const different of [changed, { steps: [first, { keys: ['add', 'three'] }] }]) {
    const { result: r } = await replay.execute(different);
    assert.equal(r.status, 'rejected');
    assert.equal(r.error.code, 'replay_mismatch');
  }
  assert.deepEqual(await replay.execute(input), completed.reply);
  assert.equal((await replay.execute(input)).result.status, 'rejected');
});

test('Keep a partially sent step outside the confirmed prefix', async () => {
  const partial = { ...lost, status: 'interrupted',
    error: { ...lost.error, code: 'partial_input', inputSent: true, message: '只接受了第一个按键' } };
  const replay = new SequenceReplay([{ input, reply: { result: partial, lcd: null } }]);
  const { result: r } = await replay.execute(input);
  assert.equal(r.status, 'interrupted');
  assert.equal(r.executed, 1);
  assert.deepEqual(r.steps[1], attempted);
  assert.equal(r.error.inputSent, true);
  assert.equal(r.stack, null);
});

test('A missing receipt leaves transmission null and blocks automatic retry or consumption of the next write', async () => {
  const replay = new SequenceReplay([{ input, reply: { result: lost, lcd: null } }, completed]);
  const { result: r } = await replay.execute(input);
  assert.equal(r.status, 'unknown');
  assert.equal(r.error.inputSent, null);
  assert.equal(r.steps[1].stack, null);
  assert.equal(sequenceReplySchema.safeParse({ result: { ...lost, status: 'completed' }, lcd: null }).success, false);
  const next = await replay.execute(input);
  assert.equal(next.result.status, 'rejected');
  assert.equal(next.result.error.code, 'unknown_state');
  assert.deepEqual(next.result.steps, []);
});

test('Cancellation before starting or between steps creates no snapshot for unsent input', async () => {
  const stop = { ...result, status: 'interrupted', executed: 1, steps: [confirmed], stack: confirmed.stack,
    display: null, error: { code: 'cancelled', message: '取消', step: 2, inputSent: false } };
  const replay = new SequenceReplay([{ input, reply: { result: stop, lcd: null } }]);
  const cancelled = await replay.execute(input, AbortSignal.abort());
  sequenceReplySchema.parse(cancelled);
  assert.equal(cancelled.result.status, 'interrupted');
  assert.equal(cancelled.result.executed, 0);
  assert.equal(cancelled.result.error.inputSent, false);
  assert.deepEqual(cancelled.result.steps, []);
  const wrongSuffix = await replay.execute({ steps: [first, { cmd: 'PR1' }] });
  assert.equal(wrongSuffix.result.status, 'rejected');
  assert.deepEqual((await replay.execute(input)).result, stop);
});
