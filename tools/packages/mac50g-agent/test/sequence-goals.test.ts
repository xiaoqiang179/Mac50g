import assert from 'node:assert/strict';
import test from 'node:test';
import { preflightSequence } from '../src/sequence/preflight.js';
import { sequenceGoals, verifySequenceTask } from '../src/task-verification.js';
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
  return { initial, task, progress };
}

test('完成依据为原始对象依赖与实测层序。同值不同运算、少目标或覆盖了旧栈均不能通过', async () => {
  const { initial, task, progress } = await goal();
  const verified = sequenceGoals(task, initial, progress);
  assert.ok(verified);
  assert.equal(verifySequenceTask({ values: ['4'], prints: 0 }, verified).answer, '4');
  for (const goals of [[], [{ input: 1 }], [{ cmd: 'SQ', args: [{ input: 1 }] }], [...task.goals, { level: 1 }]]) {
    assert.equal(sequenceGoals({ ...task, goals }, initial, progress), undefined);
  }
  assert.equal(sequenceGoals(task, initial, { ...progress, blocked: true }), undefined);
  progress.snapshot.identities[1] = 'changed';
  assert.equal(sequenceGoals(task, initial, progress), undefined);
});

test('过往纸带、丢失打印目标及错误的完成声明不能当作当前证据', async () => {
  const { initial, task, progress } = await goal();
  const evidence = sequenceGoals(task, initial, progress)!;
  for (const claim of [{ values: ['4'], prints: 1 }, { values: ['04'], prints: 0 }, { values: [], prints: 0 }]) {
    assert.equal(verifySequenceTask(claim, evidence).status, 'mismatch');
  }
  const target = { kind: 'object' as const, target: task.goals[0] };
  task.permit.prints = [target];
  assert.equal(sequenceGoals(task, initial, progress), undefined);
  progress.steps.at(-1)!.print = target;
  assert.equal(sequenceGoals(task, initial, progress), undefined);
  progress.snapshot.paper = { ...progress.snapshot.paper!, bytes: 3, text: '4', rawBase64: 'NA0K', lineCount: 1 };
  assert.equal(sequenceGoals(task, initial, progress)?.prints, 1);
  task.permit.generations = ['RAND'];
  assert.equal(sequenceGoals(task, initial, progress), undefined);
});

test('声明逐对象核验，层序、未知值和不精确的大整数均不得模糊匹配', () => {
  const first = { level: 1, type: 'integer' as const, value: '9007199254740993' };
  const second = { level: 2, type: 'integer' as const, value: '2' };
  const proof = { levels: [first, second], prints: 0 };
  for (const values of [['2', first.value], ['9007199254740992', '2'], [first.value]]) {
    assert.equal(verifySequenceTask({ values, prints: 0 }, proof).verified, false);
  }
  assert.equal(verifySequenceTask({ values: ['?'], prints: 0 }, {
    levels: [{ level: 1, type: 'unknown', value: null }], prints: 0,
  }).status, 'insufficient');
});
