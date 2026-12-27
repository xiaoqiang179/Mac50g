import assert from 'node:assert/strict';
import test from 'node:test';
import { opening, type ProgramGoal } from '../src/sandbox/input.js';
import type { NativeFrame } from '../src/sandbox/receipt.js';
import { SandboxSession } from '../src/sandbox/session.js';
import { reviewSandbox } from '../src/sandbox/verification.js';
import { PrivateROM, claim } from './sandbox-fixture.js';

const repair: ProgramGoal = { goal: 'repair', original: '12 3 + *', emptyStack: true };
const restore: ProgramGoal = { goal: 'repair', original: '8 +', emptyStack: true, restore: true };

async function experiment(goal?: ProgramGoal) {
  const native = new PrivateROM();
  const turn = new SandboxSession(native).begin(goal);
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
  const review = () => reviewSandbox(turn, { ...claim(turn.latest!.receipt!), restores: turn.restores,
    restarts: turn.restarts, printed: !!turn.addedBytes });
  return { turn, native, execute, review }
}

test('empty EVAL, a different source and an original above another object cannot prove the requested fault', async () => {
  for (const [body, depth] of [[undefined, 0], ['12 3 *', 0], [repair.original, 1]] as const) {
    const { execute, review, turn } = await experiment(repair);
    await execute(body, depth, true);
    await execute('12 3 * 5 +');
    assert.equal(turn.program.status?.missing, 'originalFault');
    assert.equal(review(), undefined);
  }
})

test('a corrected program above the restored original cannot be credited even after dropping the extra object', async () => {
  const { execute, review, turn } = await experiment(restore);
  await turn.perform({ action: 'save' });
  await execute('8 +', 0, true);
  await turn.perform({ action: 'restore', checkpoint: 'c1' });
  await execute('8 13 +', 1);
  await turn.perform({ action: 'run', segments: [{ gestures: [{ key: 'enter' }] }] });
  assert.equal(review(), undefined);
  assert.equal(turn.program.status?.missing, 'execution');
})

test('distinguish optional exploration from a required live pre-fault checkpoint', async () => {
  const optional = await experiment(repair);
  await optional.turn.perform({ action: 'save' });
  await optional.execute(repair.original, 0, true);
  assert.equal(optional.turn.program.status?.missing, 'execution');
  await optional.execute('12 3 * 5 +');
  assert.equal(optional.review()?.status, 'verified');

  const { turn, execute, review } = await experiment(restore);
  assert.equal(turn.program.status?.missing, 'preFaultCheckpoint');
  await turn.perform({ action: 'save' });
  assert.equal(turn.program.status?.missing, 'originalFault');
  await execute(restore.original, 0, true);
  assert.equal(turn.program.status?.missing, 'restoreCheckpoint');
  await turn.perform({ action: 'save' });
  assert.deepEqual(turn.program.status?.eligibleCheckpoints, ['c1']);
  for (let i = 0; i < 7; i++) await turn.perform({ action: 'save' });
  assert.deepEqual(turn.program.status?.eligibleCheckpoints, []);
  assert.equal(turn.program.status?.missing, 'preFaultCheckpoint');
  await execute('8 13 +');
  assert.equal(review(), undefined);
})

test('tie a repaired result to the original failure and a pre-fault checkpoint across two attempts', async () => {
  const { execute, review, turn } = await experiment(restore);
  await turn.perform({ action: 'save' });
  await execute('8 +', 0, true);
  await execute('8 13 +');
  assert.equal(review(), undefined);
  const boundary = await turn.perform({ action: 'restore', checkpoint: 'c1' });
  assert.equal(turn.program.status?.fault, boundary.receipt);
  await execute('8 +', 0, true);
  const restored = await turn.perform({ action: 'restore', checkpoint: 'c1' });
  const corrected = await execute('13 8 +');
  assert.deepEqual(turn.program.status, { plan: restore, fault: restored.receipt, execution: corrected.receipt, missing: undefined });
  assert.equal(review()?.status, 'verified');
  await turn.perform({ action: 'restore', checkpoint: 'c1' });
  await execute('13 8 +');
  assert.equal(review(), undefined);
})

test('exclude unrelated results, undeclared execution and a checkpoint saved after the fault', async () => {
  const a = await experiment();
  await a.execute('2 3 +');
  assert.equal(a.review(), undefined);
  const b = await experiment(restore);
  await b.execute('8 +', 0, true);
  await b.turn.perform({ action: 'save' });
  await b.turn.perform({ action: 'restore', checkpoint: 'c1' });
  await b.execute('8 13 +');
  assert.equal(b.review(), undefined);
  const c = await experiment(repair);
  await c.execute('12  3 + ×', 0, true);
  await c.execute('12 3 * 5 +');
  assert.equal(c.review()?.status, 'verified');
  c.native.change = frame => { frame.stack!.push(frame.stack![0]); };
  await c.turn.perform({ action: 'observe' });
  assert.equal(c.review(), undefined);
})

test('ignore a batch suffix and reject an invalid EVAL position or missing original', async () => {
  assert(!opening.safeParse({ program: { goal: 'repair', emptyStack: true } }).success);
  const { execute, turn, native, review } = await experiment({ goal: 'run', emptyStack: true });
  native.change = frame => {
    frame.requested = frame.submitted = 2;
    frame.confirmed = [['evaluate'], ['enter']];
    frame.edges.push(...frame.edges);
    frame.evaluation = { depth: 0, position: 1, body: '3 2 +' };
  };
  await turn.perform({ action: 'run', segments: [{ gestures: [{ key: 'evaluate' }, { key: 'enter' }] }] });
  assert.equal(review(), undefined);
  await assert.rejects(execute('3 2 +', 0, false, frame => { frame.evaluation!.position = 2; }), { code: 'invalidFrame' });
})
