import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SandboxFailure } from '../src/sandbox/client.js';
import { deviceAction, SandboxSession } from '../src/sandbox/session.js';
import { reviewSandbox } from '../src/sandbox/verification.js';
import { PrivateROM, claim } from './sandbox-fixture.js';

test('bind physical input to strict segments without forwarding an implicit controller or replay grant', () => {
  const keys = (args: Record<string, unknown>) => deviceAction({ id: 'x', name: 'sandbox_keys', arguments: args });
  const segments = [{ gestures: [{ chord: ['leftShift', 'space'] }, 'enter'] }];
  assert.deepEqual(keys({ segments }), {
    action: 'run', segments: [{ gestures: [{ chord: ['leftShift', 'space'] }, { key: 'enter' }] }],
  });
  for (const extra of ['session', 'role', 'socket', 'conversation', 'task', 'access', 'copy', 'usage', 'limits']) {
    assert.equal(keys({ segments, [extra]: 'private' }), undefined);
  }
  for (const g of [{ key: 'space', ms: 1600 }, { key: 'one', chord: ['two'] }, 'unknown', { copy: true }]) {
    assert.equal(keys({ segments: [{ gestures: [g] }] }), undefined);
  }
  assert.equal(deviceAction({ id: 'x', name: 'sandbox_program', arguments: { operation: 'evaluate', text: '3' } }), undefined);
});

test('restore retires the old receipts and later checkpoints, paper and machine identities remain local', async () => {
  const native = new PrivateROM();
  const session = new SandboxSession(native);
  const turn = session.begin();
  const old = await turn.perform({ action: 'start' });
  assert.equal(old.stack?.levels[0].value, '5');
  const saved = await turn.perform({ action: 'save' });
  assert.equal(saved.checkpoint, 'c1');
  await turn.perform({ action: 'save' });
  native.change = frame => {
    frame.paper = 'NQ0K';
    frame.paperText = '5';
    frame.paperLines = 1;
  };
  const printed = await turn.perform({ action: 'program', operation: 'evaluate' });
  assert.equal(printed.printer?.addedBytes, 3);
  assert.equal(reviewSandbox(turn, claim(printed.receipt!)), undefined);
  assert.equal(reviewSandbox(turn, { ...claim(printed.receipt!), printed: true })?.status, 'verified');
  native.change = undefined;
  const current = await turn.perform({ action: 'restore', checkpoint: 'c1' });
  assert.equal(turn.addedBytes, 0);
  assert.equal(current.attempt, 2);
  assert.deepEqual(session.saved(), ['c1']);
  await assert.rejects(turn.perform({ action: 'restore', checkpoint: 'c2' }), { code: 'staleCheckpoint' });
  assert.equal(native.calls.length, 5);
  assert.equal(reviewSandbox(turn, claim(current.receipt!))?.answer, 'The value is 5.');
  assert.doesNotMatch(JSON.stringify(current), /paperID|nibblesBase64|conversation|session|instance|revision/);
  for (const stale of ['s1', 'f1', 'lcd', old.receipt!, printed.receipt!]) {
    assert.equal(reviewSandbox(turn, { ...claim(stale), receipt: current.receipt }), undefined);
  }
  for (const extra of [{ values: ['9'] }, { answer: '{{f2}}' }, { values: [] }, { printed: true }]) {
    assert.equal(reviewSandbox(turn, { ...claim(current.receipt!), ...extra }), undefined);
  }
  await turn.perform({ action: 'restart' });
  assert.equal(turn.accepts(current.receipt!), false);
  assert.deepEqual(session.saved(), []);
  await session.close();
  assert.equal(native.calls.at(-1)!.action, 'close');
  assert.throws(() => session.begin());
});

test('a missing or broken frame, disordered edges and foreign owners never produce usable evidence', async () => {
  for (const corruption of [
    { role: 'foreground' }, { task: 2 }, { session: 'foreign' }, { sequence: 1 },
    { instance: '00000000-0000-4000-8000-000000000000' }, { revision: 8 }, { display: undefined },
    { stack: undefined }, { stack: ['invalid'] }, { png: undefined }, { paper: undefined },
    { paperID: '00000000-0000-4000-8000-000000000000' }, { edges: [] }, { confirmed: [['one']] },
    { softKeys: [] }, { privateCopy: 'secret' },
  ]) {
    const native = new PrivateROM();
    const turn = new SandboxSession(native).begin();
    const before = await turn.perform({ action: 'start' });
    native.change = frame => Object.assign(frame, corruption);
    await assert.rejects(turn.perform({ action: 'run', segments: [{ gestures: [{ key: 'enter' }] }] }), SandboxFailure);
    assert.equal(reviewSandbox(turn, claim(before.receipt!)), undefined);
    assert.equal(turn.latest, undefined);
  }
});

test('restrict inspection to observations and stop unchanged screens and stale turns', async () => {
  const native = new PrivateROM();
  const session = new SandboxSession(native, undefined, 'inspect');
  const turn = session.begin();
  await turn.perform({ action: 'start' });
  await assert.rejects(turn.perform({ action: 'program', operation: 'evaluate' }), { code: 'accessDenied' });
  for (let i = 0; i < 3; i++) await turn.perform({ action: 'observe' });
  assert.equal(turn.stalled, true);
  const next = session.begin();
  await assert.rejects(turn.perform({ action: 'observe' }), { code: 'accessDenied' });
  await next.perform({ action: 'start' });
  assert.equal(native.calls.length, 5);
  assert.equal(next.scope?.task, 2);
  assert.equal(next.scope?.session, turn.scope?.session);
});
