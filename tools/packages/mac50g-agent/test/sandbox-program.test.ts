import assert from 'node:assert/strict';
import test from 'node:test';
import type { NativeFrame } from '../src/sandbox/receipt.js';
import { deviceAction, SandboxSession } from '../src/sandbox/session.js';
import { PrivateROM } from './sandbox-fixture.js';

async function experiment() {
  const native = new PrivateROM();
  const turn = new SandboxSession(native).begin();
  await turn.perform({ action: 'start' });

  async function execute(body?: string, depth = 0, fault = false, change?: (frame: NativeFrame) => void) {
    native.change = frame => {
      frame.confirmed = [['evaluate']];
      if (body !== undefined) frame.evaluation = { position: 1, depth, body };
      if (fault) {
        frame.outcome = 'romError';
        delete frame.stack;
        frame.display!.kind = 'error';
        frame.display!.text = body ? '! * Error: Too Few Arguments' : '! EVAL Error: Too Few Arguments';
      }
      change?.(frame);
    };
    try {
      return await turn.perform({ action: 'run', segments: [{ gestures: [{ key: 'evaluate' }] }] });
    } finally { native.change = undefined; }
  }
  return { turn, native, execute };
}

test('sandbox startup has no program goal, source or recovery declaration', () => {
  const call = (args: object) => deviceAction({ id: 'start', name: 'start_sandbox', arguments: { ...args } });
  assert.deepEqual(call({}), { action: 'start' });
  assert.equal(call({ program: { goal: 'run', original: '14 2 * -', emptyStack: true } }), undefined);
  assert.equal(call({ program: { goal: 'repair', original: '8 +', emptyStack: true, restore: true } }), undefined);
});

test('empty EVAL, substituted source and residual operands remain distinct in the actual observations', async () => {
  for (const [body, depth] of [[undefined, 0], ['12 3 *', 0], ['12 3 + *', 1]] as const) {
    const { execute, turn } = await experiment();
    const failure = await execute(body, depth, true);
    assert.equal(failure.outcome, 'romError');
    assert.equal(turn.deviceStatus, 'partial');
    assert.equal(turn.delivery(), undefined);
    assert.deepEqual(failure.evaluation, body !== undefined ? { position: 1, body, depth } : undefined);
    const revised = await execute('12 3 * 5 +');
    assert.equal(revised.evaluation?.depth, 0);
    assert.notEqual(failure.receipt, revised.receipt);
    assert.equal(failure.evaluation?.body, body);
    assert.equal(failure.evaluation?.depth, body === undefined ? undefined : depth);
  }
});

test('a restored program under the correction remains in the trace after the extra level is dropped', async () => {
  const { turn, execute } = await experiment();
  await turn.perform({ action: 'save' });
  const before = await execute('8 +', 0, true);
  await turn.perform({ action: 'restore', checkpoint: 'c1' });
  const later = await execute('8 13 +', 1);
  assert.equal(turn.accepts(before.receipt!), false);
  await turn.perform({ action: 'run', segments: [{ gestures: [{ key: 'enter' }] }] });
  assert.deepEqual(later.evaluation, { position: 1, body: '8 13 +', depth: 1 });
  assert.equal(turn.latest?.evaluation, undefined);
  assert.equal(turn.delivery()?.application, undefined);
});

test('a new recovery neither resurrects a discarded result nor makes an evicted alias current', async () => {
  const { turn, execute } = await experiment();
  await turn.perform({ action: 'save' });
  const original = await execute('8 +', 0, true);
  await turn.perform({ action: 'restore', checkpoint: 'c1' });
  const corrected = await execute('13 8 +');
  assert.equal(turn.deviceStatus, 'verified');
  await turn.perform({ action: 'restore', checkpoint: 'c1' });
  assert.equal(turn.deviceStatus, 'readback');
  for (const previous of [original, corrected]) assert(!turn.accepts(previous.receipt!));
  for (let i = 0; i < 8; i++) await turn.perform({ action: 'save' });
  await assert.rejects(turn.perform({ action: 'restore', checkpoint: 'c1' }), { code: 'staleCheckpoint' });
});

test('record the actual EVAL position even inside a batch, rejecting a forged position', async () => {
  const { execute, turn, native } = await experiment();
  native.change = frame => {
    frame.requested = frame.submitted = 2;
    frame.confirmed = [['evaluate'], ['enter']];
    frame.edges.push(...frame.edges);
    frame.evaluation = { depth: 0, position: 1, body: '3 2 +' };
  };
  const batch = await turn.perform({ action: 'run', segments: [{ gestures: [{ key: 'evaluate' }, { key: 'enter' }] }] });
  assert.equal(batch.evaluation?.position, 1);
  assert.equal(batch.confirmed.length, 2);
  assert.equal(turn.delivery()?.application, undefined);
  await assert.rejects(execute('3 2 +', 0, false, frame => { frame.evaluation!.position = 2; }), { code: 'invalidFrame' });
  assert.equal(turn.deviceStatus, 'unknown');
});
