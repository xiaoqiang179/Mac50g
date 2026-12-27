import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SandboxFailure } from '../src/sandbox/client.js';
import { retainAlgebraicValue, type NativeFrame } from '../src/sandbox/receipt.js';
import { SandboxSession } from '../src/sandbox/session.js';
import { reviewSandbox } from '../src/sandbox/verification.js';
import { PrivateROM, claim } from './sandbox-fixture.js';

const enter = { action: 'run' as const, segments: [{ gestures: [{ key: 'enter' as const }] }] };

function algebraic(frame: NativeFrame) {
  delete frame.stack;
  frame.display!.kind = 'algebraic';
  frame.display!.text = "RAD XYZ HEX R= 'X' ALG\n{HOME}\n:2+3 5";
}

test('accept a confirmed ALG scalar without manufacturing a stack or a foreground application', async () => {
  const native = new PrivateROM();
  native.change = (frame, input) => {
    algebraic(frame);
    if (input.action === 'run') frame.algebraicValue = '5';
  };
  const turn = new SandboxSession(native).begin();
  const before = await turn.perform({ action: 'start' });
  assert.equal(before.algebraicValue, undefined);
  assert.equal(reviewSandbox(turn, claim(before.receipt!)), undefined);
  const result = await turn.perform(enter);
  assert.equal(result.algebraicValue, '5');
  assert.equal(result.stack, null);
  assert.equal(turn.delivery(['5'])?.application, undefined);
  const answer = claim(result.receipt!);
  assert.equal(reviewSandbox(turn, answer)?.answer, 'The value is 5.');
  for (const values of [[], ['05'], ['6'], ['5', '5']]) {
    assert.equal(reviewSandbox(turn, { ...answer, values, answer: 'Read the display.',
      checks: [{ ...answer.checks[0], finding: 'Inspected.' }] }), undefined);
  }
  const observed = await turn.perform({ action: 'observe' });
  assert.equal(observed.algebraicValue, '5');
  const saved = await turn.perform({ action: 'save' });
  assert.equal(saved.algebraicValue, '5');
  const restored = await turn.perform({ action: 'restore', checkpoint: saved.checkpoint });
  assert.equal(restored.algebraicValue, undefined);
  assert.equal(restored.stack, null);
  assert.equal(reviewSandbox(turn, { ...claim(restored.receipt!), restores: 1 }), undefined);
});

test('a verified ALG mode observation needs no scalar but an unfinished entry cannot certify completion', async () => {
  const native = new PrivateROM();
  native.change = (frame, input) => {
    algebraic(frame);
    frame.display!.text = "GRD XYZ HEX R= 'X' ALG\n{HOME}";
    if (input.action === 'run') frame.display!.kind = 'entry';
  };
  const turn = new SandboxSession(native).begin();
  const before = await turn.perform({ action: 'start' });
  const mode = (receipt: string) => ({ receipt, values: [], printed: false, answer: 'The mode is ALG.',
    checks: [{ status: 'met', evidence: [receipt], finding: 'ALG', requirement: 'Read the mode' }] });
  assert.equal(reviewSandbox(turn, mode(before.receipt!))?.status, 'readback');
  const pending = await turn.perform(enter);
  assert.equal(reviewSandbox(turn, mode(pending.receipt!)), undefined);
});

test('never inherit an ALG scalar across a changed bitmap, an input or a new attempt', () => {
  const prior = { receipt: 'old', attempt: 1, stack: null, algebraicValue: '5',
    display: { kind: 'algebraic' as const, text: "RAD DEC ALG\n5", modifiers: 0, unrecognizedInkRatio: 0, softKeys: [] },
    image: { type: 'image' as const, mediaType: 'image/png' as const, data: 'original' } };
  for (const change of [{ attempt: 2 }, { image: { ...prior.image, data: 'other' } },
    { display: { ...prior.display, modifiers: 1 } }, { display: { ...prior.display, text: 'unreadable' } }]) {
    const current = { ...prior, ...change, receipt: 'new', algebraicValue: undefined };
    retainAlgebraicValue('observe', prior, current);
    assert.equal(current.algebraicValue, undefined);
  }
  for (const action of ['start', 'run', 'program', 'restore', 'restart']) {
    const current = { ...prior, receipt: 'new', algebraicValue: undefined };
    retainAlgebraicValue(action, prior, current);
    assert.equal(current.algebraicValue, undefined);
  }
});

test('reject ALG numbers attached to an unrelated input, screen or nonnumeric result', async () => {
  for (const corrupt of [
    (f: NativeFrame) => { f.display!.kind = 'entry'; },
    (f: NativeFrame) => { f.display!.text = "RAD XYZ DEC R= 'X'\n{HOME}\n1: 5"; },
    (f: NativeFrame) => { f.display!.modifiers = 1; },
    (f: NativeFrame) => { f.confirmed = [['one']]; },
    (f: NativeFrame) => { f.outcome = 'screenChanged'; },
    (f: NativeFrame) => { f.algebraicValue = '1/5'; },
    (f: NativeFrame) => { f.algebraicValue = '25'; },
    (f: NativeFrame) => { f.algebraicValue = '5◄'; },
  ]) {
    const native = new PrivateROM();
    const turn = new SandboxSession(native).begin();
    await turn.perform({ action: 'start' });
    native.change = frame => {
      algebraic(frame);
      frame.algebraicValue = '5';
      corrupt(frame);
    };
    await assert.rejects(turn.perform(enter), SandboxFailure);
    assert.equal(turn.latest, undefined);
  }
});
