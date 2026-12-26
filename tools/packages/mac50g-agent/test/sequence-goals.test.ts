import assert from 'node:assert/strict';
import test from 'node:test';
import { preflightSequence } from '../src/sequence/preflight.js';
import { finishClaim } from '../src/sequence/dialogue.js';
import { sequenceGoals, verifySequenceTask } from '../src/task-verification.js';
import { claimFor, fixture, operations } from './sequence-host.js';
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

test('Verify provenance and actual order and reject equivalent values from other operations, missing goals, or stack damage', async () => {
  const { initial, task, progress } = await goal();
  const verified = sequenceGoals(task, initial, progress);
  assert.ok(verified);
  assert.equal(verifySequenceTask(claimFor(['4']), verified).answer, '4');
  for (const goals of [[], [{ input: 1 }], [{ cmd: 'SQ', args: [{ input: 1 }] }], [...task.goals, { level: 1 }]]) {
    assert.equal(sequenceGoals({ ...task, goals }, initial, progress), undefined);
  }
  assert.equal(sequenceGoals(task, initial, { ...progress, blocked: true }), undefined);
  progress.snapshot.identities[1] = 'changed';
  assert.equal(sequenceGoals(task, initial, progress), undefined);
});

test('Earlier tape, missing print targets, and false declarations cannot establish current success', async () => {
  const { initial, task, progress } = await goal();
  const evidence = sequenceGoals(task, initial, progress)!;
  for (const claim of [claimFor(['4'], 1), claimFor(['04']), claimFor([])]) {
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

test('Reject bare stack and print counts, incomplete checks, empty answers, and unsubstantiated completion claims', () => {
  const claim = claimFor(['4']);
  const [item] = claim.checks;
  assert.ok(finishClaim.safeParse(claim).success);
  for (const patch of [
    { checks: undefined }, { checks: [] }, { answer: undefined }, { answer: '  ' }, { completion: 'complete' },
    { checks: [{ ...item, requirement: '' }] }, { checks: [{ ...item, finding: ' ' }] },
    { checks: [{ ...item, status: 'success' }] }, { checks: [{ ...item, evidence: [1] }] },
    { checks: [{ ...item, verified: true }] },
  ]) assert.equal(finishClaim.safeParse({ ...claim, ...patch }).success, false);
});

test('Share references only for the same final level and require distinct citations for earlier equal values', async () => {
  const { initial, task, progress } = await goal();
  const stack = progress.snapshot.stack!;
  const evidence = sequenceGoals(task, initial, { ...progress, receipts: [{ step: 2, stack }, { step: 3, stack }] })!;
  const proof = (ref: string, finding: string, answer: string) => {
    const claim = claimFor(['4']);
    claim.checks[0].evidence = [ref];
    claim.checks[0].finding = finding;
    return verifySequenceTask({ ...claim, answer }, evidence);
  };
  assert.equal(proof('s3', '已相加', '结果 {{f1}}').answer, '结果 4');
  assert.equal(proof('s3.1', '核对 {{f1}}', '{{f1}}').review?.checks[0].finding, '核对 4');
  assert.equal(proof('f1', '核对 {{s3.1}}', '{{s3.1}}').answer, '4');
  assert.equal(proof('s2.1', '{{s2.1}}', '{{s2.1}}').answer, '4');
  for (const ref of ['s2.1', 's3.2', 's4.1', 'f2']) {
    assert.equal(proof('f1', '核对', '{{' + ref + '}}').verified, false, ref);
  }
  assert.equal(proof('s2.1', '{{f1}}', '{{f1}}').verified, false);
  assert.equal(verifySequenceTask(claimFor(['9']), evidence).status, 'mismatch');
});

test('Cite only confirmed steps, known levels, and current prints and expand only referenced values', async () => {
  const { initial, task, progress } = await goal();
  const evidence = sequenceGoals(task, initial, progress)!;
  const claim = claimFor(['4']);
  const item = claim.checks[0];
  for (const refs of [[], ['s0'], ['s4'], ['s1.1'], ['f2'], ['p1'], ['__proto__'], ['f1', 'other']]) {
    const verdict = verifySequenceTask({ ...claim, checks: [{ ...item, evidence: refs, finding: '核对' }],
      answer: '未经核实的断言' }, evidence);
    assert.equal(verdict.verified, false);
    assert.equal(verdict.review, undefined);
    assert.doesNotMatch(verdict.answer, /未经核实的断言/);
  }
  for (const answer of ['{{f2}}', '{{s1.1}}', '{{f1', '{{final}}', '{{p1}}']) {
    assert.equal(verifySequenceTask({ ...claim, answer }, evidence).status, 'insufficient');
  }
  const valid = verifySequenceTask({ ...claim, checks: [{ ...item, evidence: ['f1', 's3', 'lcd', 'preserved'] }],
    answer: '两个输入相加等于 {{f1}}，原栈未改动。' }, evidence);
  assert.equal(valid.answer, '两个输入相加等于 4，原栈未改动。');
  assert.equal(valid.review?.checks[0].finding, '4');
  assert.equal(valid.review?.completion, 'complete');
});

test('Treat reference syntax in device values literally and bound the total expansion size', () => {
  const value = '{{other}}';
  const proof = { levels: [{ level: 1, type: 'string' as const, value }], prints: 0 };
  assert.equal(verifySequenceTask(claimFor([value]), proof).answer, value);
  const big = '1'.repeat(4000);
  const oversized = verifySequenceTask({ ...claimFor([big]), answer: '{{f1}}'.repeat(22) },
    { levels: [{ level: 1, type: 'integer', value: big }], prints: 0 });
  assert.equal(oversized.verified, false);
});

test('Check each declared object exactly and reject wrong order, unknowns, and rounded large integers', () => {
  const first = { level: 1, type: 'integer' as const, value: '9007199254740993' };
  const second = { level: 2, type: 'integer' as const, value: '2' };
  const proof = { levels: [first, second], prints: 0 };
  for (const values of [['2', first.value], ['9007199254740992', '2'], [first.value]]) {
    assert.equal(verifySequenceTask(claimFor(values), proof).verified, false);
  }
  assert.equal(verifySequenceTask(claimFor(['?']), {
    levels: [{ level: 1, type: 'unknown', value: null }], prints: 0,
  }).status, 'insufficient');
});

test('Verification reasons follow the request language without translating the claim or changing the evidence', () => {
  const proof = { levels: [{ level: 1, type: 'integer' as const, value: '42' }], prints: 1 };
  const claim = { ...claimFor(['42'], 1), answer: '实测 {{f1}}' };
  for (const language of ['en', 'zh-Hans', undefined] as const) {
    const ok = verifySequenceTask(claim, proof, language);
    const wrong = verifySequenceTask({ ...claim, prints: 2 }, proof, language);
    const missing = verifySequenceTask(claim, {
      levels: [{ level: 1, type: 'unknown', value: null }], prints: 1,
    }, language);
    const invalid = verifySequenceTask({ ...claim, answer: '{{f2}}' }, proof, language);
    assert.deepEqual([ok.status, wrong.status, missing.status, invalid.status],
      ['verified', 'mismatch', 'insufficient', 'insufficient']);
    assert.equal(ok.answer, '实测 42');
    for (const verdict of [ok, wrong, missing, invalid]) {
      assert.equal(/\p{Script=Han}/u.test(verdict.reason), language !== 'en');
      assert.equal(verdict.reasonText[language ?? 'zh-Hans'], verdict.reason);
      assert.doesNotMatch(verdict.reasonText.en, /\p{Script=Han}/u);
      assert.match(verdict.reasonText['zh-Hans'], /\p{Script=Han}/u);
      if (!verdict.verified) assert.equal(verdict.answer, verdict.reason);
    }
    assert.notEqual(missing.reason, wrong.reason);
  }
});
