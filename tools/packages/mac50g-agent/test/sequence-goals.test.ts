import assert from 'node:assert/strict';
import test from 'node:test';
import { preflightSequence } from '../src/sequence/preflight.js';
import { measuredValues, sequenceGoals } from '../src/task-verification.js';
import { fixture, operations } from './sequence-host.js';
import { observe } from './sequence-sample.js';

async function goal() {
  const f = await fixture();
  const initial = f.initial;
  const permit = f.state.permit;
  const input = { input: 1 };
  const task = { permit, goals: [{ cmd: '+', args: [input, input] }] };
  const plan = preflightSequence({ steps: operations }, permit, {
    header: initial.frame!.display!.text.split('\n')[0], stack: initial.stack!,
    model: 'HP50g', rom: '2.15', ready: true, identities: initial.identities,
  });
  assert.ok('steps' in plan);
  const progress = { steps: plan.steps, snapshot: await observe(f.frames[3]), blocked: false };
  return { f, initial, task, progress, plan };
}

test('Verify provenance and actual order and reject equivalent values from other operations, missing goals, or stack damage', async () => {
  const { initial, task, progress } = await goal();
  const verified = sequenceGoals(task, initial, progress);
  assert.ok(verified);
  assert.deepEqual(verified.levels, [{ level: 1, type: 'integer', value: '4' }]);
  assert.equal(verified.prints, 0);
  assert.deepEqual(verified.execution?.summary, {
    steps: 3, actions: { s1: ['PUSH'], s2: ['DUP'], s3: ['+'] }, printSteps: [], generationSteps: [], preserved: 1,
  });
  for (const goals of [[], [{ input: 1 }], [{ cmd: 'SQ', args: [{ input: 1 }] }], [...task.goals, { level: 1 }]]) {
    assert.equal(sequenceGoals({ ...task, goals }, initial, progress), undefined);
  }
  assert.equal(sequenceGoals(task, initial, { ...progress, blocked: true }), undefined);
  progress.snapshot.identities[1] = 'changed';
  assert.equal(sequenceGoals(task, initial, progress), undefined);
});

test('Check actual print and generation counts against the original roll and granted targets', async () => {
  const { initial, task, progress } = await goal();
  const target = { kind: 'object' as const, target: task.goals[0] };
  task.permit.prints = [target];
  assert.equal(sequenceGoals(task, initial, progress), undefined);
  progress.steps.at(-1)!.print = target;
  assert.equal(sequenceGoals(task, initial, progress), undefined);
  progress.snapshot.paper = { ...progress.snapshot.paper!, bytes: 3, text: '4', rawBase64: 'NA0K', lineCount: 1 };
  assert.equal(sequenceGoals(task, initial, progress)?.prints, 1);
  const priorRoll = initial.paper;
  initial.paper = progress.snapshot.paper;
  assert.equal(sequenceGoals(task, initial, progress), undefined, 'The tape already contained that output');
  initial.paper = { ...priorRoll!, paperID: 'other-roll' };
  assert.equal(sequenceGoals(task, initial, progress), undefined);
  initial.paper = priorRoll;
  task.permit.generations = ['RAND'];
  assert.equal(sequenceGoals(task, initial, progress), undefined);
});

test('Retain each intermediate reading in order and never synthesize missing receipts from the endpoint', async () => {
  const { f, initial, task, progress } = await goal();
  const receipts = await Promise.all(f.frames.slice(1).map(async (frame, i) =>
    ({ step: i + 1, stack: (await observe(frame)).stack! })));
  const actual = sequenceGoals(task, initial, { ...progress, receipts });
  assert.deepEqual(actual?.execution?.receipts?.map(r => [r.step, r.stack.levels.map(l => l.value)]),
    [[1, ['2', '7']], [2, ['2', '2', '7']], [3, ['4', '7']]]);
  assert.equal(sequenceGoals(task, initial, progress)?.execution?.receipts, undefined);
});

test('Missing or uncertain effects invalidate verification even when the last stack still matches', async () => {
  const { initial, task, progress, plan } = await goal();
  const uncertain = { writeID: 'pending', attempted: plan, step: plan.steps[0] };
  assert.equal(sequenceGoals(task, initial, { ...progress, uncertain }), undefined);
  for (const snapshot of [
    { ...progress.snapshot, stack: null }, { ...progress.snapshot, issue: 'readback failed' },
    { ...progress.snapshot, device: { ...progress.snapshot.device!, sessionID: 'other-session' } },
  ]) assert.equal(sequenceGoals(task, initial, { ...progress, snapshot }), undefined);
});

test('Keep exact values in level order without expanding placeholders or replacing unknowns', () => {
  const first = { level: 1, type: 'integer' as const, value: '9007199254740993' };
  const second = { level: 2, type: 'string' as const, value: '{{f1}}' };
  assert.deepEqual(measuredValues([first, second]), ['9007199254740993', '{{f1}}']);
  assert.deepEqual(measuredValues([]), []);
  assert.equal(measuredValues([first, { level: 2, type: 'unknown', value: null }]), undefined);
  assert.equal(measuredValues([{ level: 1, type: 'unknown', value: null }, second]), undefined);
});
