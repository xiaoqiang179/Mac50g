import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Exploration } from '../src/interaction/exploration.js';
import { SandboxSession } from '../src/sandbox/session.js';
import { SandboxFailure } from '../src/sandbox/client.js';
import { PrivateROM } from './sandbox-fixture.js';

// Exercise the production host protocol with a private synthetic peer only.
function fixture(controlTaskID?: string) {
  const rom = new PrivateROM();
  const session = new SandboxSession({ call(input, signal) {
    if (input.action === 'close' || input.action === 'start' && input.copy === true) {
      rom.instance = randomUUID();
      rom.session = randomUUID();
      rom.paperID = randomUUID();
      rom.revision = 0;
    }
    return rom.call(input, signal);
  } });
  return { rom, session, host: new Exploration(session, controlTaskID) };
}

const enter = { segments: [{ gestures: ['enter'] }] };
const dispatch = (host: Exploration, name: string, args: Record<string, unknown> = {}, signal = new AbortController().signal) =>
  host.handle({ id: randomUUID(), name, arguments: args }, signal);
const start = (host: Exploration, source: string) => dispatch(host, 'start_sandbox', { source });

test('A private experiment can return, re-read and continue without shipping evidence, repeated keys or a budget reset', async () => {
  const { host, session, rom } = fixture();
  assert.deepEqual(host.tools().map(t => t.name), ['start_sandbox']);
  assert.equal((await start(host, 'continue')).data.status, 'rejected');
  assert.equal(rom.calls.length, 0);
  const fresh = await start(host, 'clean');
  assert.equal(fresh.data.status, 'ok');
  assert.equal(fresh.data.delivered, false);
  assert.equal(fresh.image?.type, 'image');
  assert.equal(host.active, true);
  assert.equal((fresh.data.legends as unknown[]).length, 51);
  assert.equal((await dispatch(host, 'sandbox_keys', enter)).data.inputSent, true);
  const left = await dispatch(host, 'return_to_foreground');
  assert.equal(host.active, false);
  assert.equal(left.data.delivered, false);
  assert.equal(left.data.foregroundReadRequired, true);
  assert.equal(left.image, undefined);
  assert.equal(left.data.stack, undefined);
  assert.equal((await dispatch(host, 'sandbox_keys', enter)).data.status, 'rejected');
  assert.equal((await start(host, 'continue')).data.status, 'ok');
  assert.deepEqual(rom.calls.map(c => c.action), ['start', 'run', 'observe']);
  assert.deepEqual(rom.calls.map(c => c.task), [1, 1, 1]);
  await dispatch(host, 'return_to_foreground');
  const next = new Exploration(session);
  const observed = await start(next, 'continue');
  assert.ok(observed.data.previousTurnHistoryOnly);
  assert.equal(rom.calls.at(-1)?.task, 2);
  assert.equal(rom.calls.at(-1)?.action, 'start');
  assert.equal(rom.calls.at(-1)?.copy, undefined);
  assert.equal((await start(host, 'clean')).data.status, 'rejected');
  assert.equal(rom.calls.length, 4);
});

test('Using a local copy requires a host task and never accepts a model-supplied token or an alternate source', async () => {
  const { host: denied, rom: untouched } = fixture();
  assert.equal((await start(denied, 'copy')).data.status, 'rejected');
  assert.equal(untouched.calls.length, 0);
  const id = randomUUID();
  const { host, session, rom } = fixture(id);
  for (const extra of [{ controlTaskID: id }, { copy: true }, { action: 'document' }, { session: rom.session }]) {
    const reply = await dispatch(host, 'start_sandbox', { source: 'copy', ...extra });
    assert.equal(reply.data.status, 'rejected');
    assert.equal(rom.calls.length, 0);
  }
  await start(host, 'clean');
  await dispatch(host, 'sandbox_checkpoint', { action: 'save' });
  assert.deepEqual(session.saved(), ['c1']);
  await dispatch(host, 'return_to_foreground');
  const copied = await start(host, 'copy');
  assert.deepEqual(rom.calls.at(-1), { action: 'start', task: 1, conversation: session.conversation,
    copy: true, controlTaskID: id });
  assert.equal(copied.data.status, 'ok');
  assert.deepEqual(session.saved(), []);
  for (const secret of [id, rom.session, rom.instance, session.conversation, rom.paperID]) {
    assert.equal(JSON.stringify(copied).includes(secret), false);
  }
  assert.equal((await dispatch(host, 'sandbox_checkpoint', { action: 'restore', checkpoint: 'c1' })).data.status, 'rejected');
  await dispatch(host, 'return_to_foreground');
  await start(host, 'clean');
  assert.deepEqual(rom.calls.slice(-2).map(c => [c.action, c.task]), [['close', 1], ['start', 1]]);
  assert.equal(rom.calls.filter(c => c.copy).length, 1);
});

test('Failed copying cannot become a clean boot, private document or foreground delivery', async () => {
  const { host, rom } = fixture(randomUUID());
  rom.change = () => { throw new SandboxFailure('accessDenied'); };
  const result = await start(host, 'copy');
  assert.equal(host.active, false);
  assert.equal(result.data.error, 'accessDenied');
  assert.equal(result.data.delivered, false);
  assert.deepEqual(rom.calls.map(c => c.action), ['start']);
  for (const name of ['apply', 'document', 'verify', 'return_to_foreground']) {
    assert.equal((await dispatch(host, name)).data.status, 'rejected');
  }
  assert.equal(rom.calls.length, 1);
});

test('A private instruction limit preserves the confirmed prefix across recovery without a forced retry or cutoff', async () => {
  const { host, rom } = fixture();
  let consumed = 0;
  rom.change = (frame, input) => {
    if (input.action === 'run') {
      consumed += 4_000_000;
      Object.assign(frame, { outcome: 'stopped', stop: 'instructions', display: undefined, png: undefined,
        stack: undefined, paper: undefined });
    }
    frame.usage.instructions = consumed;
  };
  await start(host, 'clean');
  await dispatch(host, 'sandbox_checkpoint', { action: 'save' });
  for (const action of ['restore', 'restart']) {
    const stopped = await dispatch(host, 'sandbox_keys', enter);
    assert.equal(stopped.data.status, 'interrupted');
    assert.equal(stopped.data.inputSent, true);
    assert.equal(host.tools().some(t => t.name === 'sandbox_keys'), false);
    assert.equal((await dispatch(host, 'sandbox_keys', enter)).data.status, 'rejected');
    const recovery = await dispatch(host, 'sandbox_checkpoint', action === 'restore' ? { action, checkpoint: 'c1' } : { action });
    assert.equal(recovery.data.status, 'ok');
    const [diagnostic] = (recovery.data.recovery as any).diagnostics;
    assert.equal(diagnostic.stop, 'instructions');
    assert.deepEqual(diagnostic.confirmed, [['enter']]);
    assert.equal(diagnostic.before, '1: 5');
    assert.equal(host.tools().some(t => t.name === 'sandbox_keys'), true);
  }
  for (let i = 0; i < 8; i++) {
    const history = await dispatch(host, 'read_history');
    const read = await dispatch(host, 'read_sandbox');
    assert.ok(read.data.repeated);
    assert.equal(read.data.status, 'ok');
    assert.equal(history.data.status, 'ok');
    assert.ok((history.data.entries as any[]).some(e => e.historical && e.stop === 'instructions'));
  }
  assert.equal(rom.calls.filter(c => c.action === 'run').length, 2);
  assert.ok(host.active);
});

test('An invalid or cancelled private call does not expose transport details or issue follow-up input', async () => {
  const { host, rom } = fixture();
  await start(host, 'clean');
  await assert.rejects(dispatch(host, 'sandbox_keys', enter, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(rom.calls.length, 1);
  rom.change = () => { throw Error('private path and credential'); };
  const unknown = await dispatch(host, 'sandbox_keys', enter);
  assert.equal(unknown.data.status, 'unknown');
  assert.equal(unknown.data.inputSent, null);
  assert.doesNotMatch(JSON.stringify(unknown), /private path|credential/);
  assert.equal((await dispatch(host, 'sandbox_keys', enter)).data.status, 'rejected');
  assert.equal(rom.calls.length, 2);
});

test('The dispatch receipt determines recovery even when identical error names have different effects', async () => {
  const { host, rom } = fixture();
  await start(host, 'clean');
  for (const code of ['newValidation', 'invalidGesture']) {
    rom.change = () => { throw new SandboxFailure(code, false); };
    const rejected = await dispatch(host, 'sandbox_keys', enter);
    assert.equal(rejected.data.status, 'rejected');
    assert.equal(rejected.data.inputSent, false);
    assert.ok(host.tools().some(t => t.name === 'sandbox_keys'));

    rom.change = () => { throw new SandboxFailure(code); };
    const unknown = await dispatch(host, 'sandbox_keys', enter);
    assert.equal(unknown.data.status, 'unknown');
    assert.equal(unknown.data.inputSent, null);
    const attempts = rom.calls.length;
    assert.equal((await dispatch(host, 'sandbox_keys', enter)).data.status, 'rejected');
    assert.equal((await dispatch(host, 'sandbox_checkpoint', { action: 'restart' })).data.status, 'rejected');
    assert.equal(rom.calls.length, attempts);
    rom.change = undefined;
    const observed = await dispatch(host, 'read_sandbox');
    assert.equal(observed.data.status, 'ok');
    assert.equal(rom.calls.at(-1)?.action, 'observe');
    assert.equal(rom.calls.length, attempts + 1);
  }
  const history = await dispatch(host, 'read_history');
  const entries = history.data.entries as Record<string, unknown>[];
  assert.deepEqual(entries.slice(1, 3).map(e => [e.outcome, e.inputSent]), [['rejected', false], ['unknown', null]]);
});

test('A late private result cannot replace the active branch or reset cumulative usage', async () => {
  const { host, rom } = fixture();
  rom.change = frame => { frame.usage.instructions = 20; };
  await start(host, 'clean');
  rom.change = frame => { frame.usage.instructions = 1; };
  const reply = await dispatch(host, 'read_sandbox');
  assert.equal(reply.data.status, 'unknown');
  assert.equal(reply.image, undefined);
  assert.equal(reply.data.error, 'invalidUsage');
  assert.equal(host.tools().some(t => t.name === 'sandbox_keys'), false);
});
