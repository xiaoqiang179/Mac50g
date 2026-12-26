import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCheckpoint } from '../src/checkpoint.js';
import { applySandbox } from '../src/sandbox/apply.js';
import { SandboxSession, type VerifiedSandbox } from '../src/sandbox/session.js';
import type { SequenceReview } from '../src/sequence/review.js';
import { PrivateROM } from './sandbox-fixture.js';
import { countedFixture } from './sequence-host.js';

async function setup(print = false) {
  const native = new PrivateROM();
  const checks: number[] = [];
  let stale = false;
  const sandbox = new SandboxSession({
    call: async (args, signal) => {
      if (args.action !== 'verify') return native.call(args, signal);
      checks.push(Number(args.sequence));
      return { ready: !stale };
    },
  });
  const turn = sandbox.begin();
  await turn.perform({ action: 'start' });
  const host = await countedFixture();
  if (print) {
    const last = host.raw(4, 7);
    Object.assign(last.printer, { text: '4', lineCount: 1, bytes: 3, rawBase64: Buffer.from('4\r\n').toString('base64') });
    host.frames.push(last);
  }
  const offer: VerifiedSandbox = {
    document: true, source: turn.scope!,
    application: { steps: [{ push: '2' }, { cmd: 'DUP' }, { cmd: '+' }, ...(print ? [{ cmd: 'PR1' }] : [])],
      expected: [{ level: 1, type: 'integer', value: '4' }], prints: +print, angle: 'RAD' },
  };
  const checkpoint = createCheckpoint();
  const run = (confirm: SequenceReview['confirm']) => applySandbox(offer, {
    intent: 'Calculate a sum', sandbox, checkpoint, confirm, language: 'en', provider: { name: 'script' },
    openCalculator: async () => host.context.mcp,
  });
  return { run, checks, host, offer, checkpoint, stale() { stale = true; } };
}

test('approve a new proposal with an unlocked foreground, recheck both sources and verify fresh paper and stack', async () => {
  const f = await setup(true);
  const result = await f.run(async draft => {
    assert.equal(f.host.log.at(-1)?.name, 'unlock_input');
    assert.equal(f.host.count(), 0);
    assert.equal(f.checks.length, 1);
    assert.deepEqual(draft.operations, ['PUSH 2', 'DUP', '+', 'PR1']);
    assert.deepEqual(draft.prints, ['+(2, 2)']);
    assert.equal(draft.preservedDepth, 1);
    draft.steps.length = 0;
    return true;
  });
  assert.equal(result.status, 'verified', result.answer);
  assert.equal(result.stack?.text, '4');
  assert.deepEqual(f.checks, [1, 1]);
  assert.equal(f.host.count(), 4);
  assert.equal(f.checkpoint.sequence.latest()?.verified, true);
  assert.doesNotMatch(JSON.stringify(result), /sandbox|snapshot|sessionID|local-only|rawBase64/);
});

test('refusal, identical foreground reentry, a stale private source or a different angle mode send no keys', async () => {
  for (const scenario of ['refuse', 'foreground', 'sandbox', 'expired', 'angle', 'unknown']) {
    const f = await setup();
    if (scenario === 'expired') f.stale();
    if (scenario === 'angle') f.offer.application!.angle = 'DEG';
    if (scenario === 'unknown') f.offer.application = undefined;
    let shown = 0;
    const result = await f.run(async () => {
      shown++;
      if (scenario === 'foreground') f.host.reenter();
      if (scenario === 'sandbox') f.stale();
      return scenario !== 'refuse';
    });
    assert.equal(shown, +['refuse', 'foreground', 'sandbox'].includes(scenario));
    assert.equal(result.verified, false);
    assert.equal(f.host.count(), 0);
    if (scenario === 'expired' || scenario === 'unknown') assert.equal(f.host.log.length, 0);
  }
});

test('unknown print delivery never borrows virtual paper or leaves a replayable suffix', async () => {
  const f = await setup(true);
  const forward = f.host.transport.handle;
  f.host.transport.handle = async (name, args, signal) => {
    const reply = await forward(name, args, signal);
    if (name === 'press_keys' && f.host.count() === 4) throw Error('Lost print receipt');
    return reply;
  };
  const result = await f.run(async () => true);
  assert.equal(result.status, 'unknown', result.answer);
  assert.equal(result.verified, false);
  assert.equal(f.host.count(), 4);
  assert.equal(f.checkpoint.sequence.latest(), undefined);
  assert.match(result.answer, /paper/);
});

test('a mismatched foreground value is reported from the real readback', async () => {
  const f = await setup();
  f.host.frames[3] = f.host.raw(5, 7);
  const result = await f.run(async () => true);
  assert.equal(result.status, 'mismatch');
  assert.equal(result.stack?.text, '5');
  assert.equal(result.verified, false);
  assert.equal(f.checkpoint.sequence.latest(), undefined);
});
