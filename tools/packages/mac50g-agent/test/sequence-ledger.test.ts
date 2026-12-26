import assert from 'node:assert/strict';
import test from 'node:test';
import { RPL_PROLOG } from '@mac50g/shared';
import { restoreSequence } from '../src/resume.js';
import { encodeCommand } from '../src/sequence/command.js';
import { createSequenceLedger, type SequenceLedger } from '../src/sequence/ledger.js';
import { MAX_SEQUENCE_STEPS } from '../src/sequence/input.js';
import { readSequenceSnapshot } from '../src/sequence/readback.js';
import { countedFixture, fixture, operations } from './sequence-host.js';
import { integer, sample } from './sequence-sample.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;
const cmd = (cmd: string) => ({ cmd });
const ledgerFor = (f: Fixture) => createSequenceLedger(f.initial, () => f.state);
const run = (f: Fixture, ledger: SequenceLedger, ...steps: unknown[]) =>
  f.run(steps, { sequence: ledger.authorization() });

// Pass mock snapshots through the production decoder so substituted
// text cannot bypass object identity checks.
const nibbles = (n: number) => Buffer.from(Array.from({ length: 5 }, (_, i) => (n >> (4 * i)) & 15));
const container = (prolog: number, ...items: string[]) =>
  Buffer.concat([nibbles(prolog), ...items.map(s => Buffer.from(s, 'base64')), nibbles(RPL_PROLOG.SEMI)]).toString('base64');
const matrix = (...rows: number[][]) =>
  container(RPL_PROLOG.DOMATRIX, ...rows.map(row => container(RPL_PROLOG.DOMATRIX, ...row.map(integer))));
const read = (f: Fixture, ...items: string[]) => ({ ...f.raw(), ...sample([...items, integer(7)]) });

test('Q12 resumes after three steps with SWAP and RANK only, local error positions, and the original matrix identity', async () => {
  const f = await fixture();
  const value = '[[1 2 3][2 4 6][1 1 1]]';
  f.state.permit = { ...f.state.permit, intent: value + ' 的行列式与秩', maxKeys: 256, inputs: [{ value }] };
  const m = matrix([1, 2, 3], [2, 4, 6], [1, 1, 1]);
  const zero = nibbles(0x273ab).toString('base64');
  f.frames.splice(1, 3, read(f, m), read(f, m, m), read(f, zero, m), read(f, m, zero), read(f, integer(2), zero));
  const ledger = ledgerFor(f);
  const start = [{ push: value }, cmd('DUP'), cmd('DET')];
  const first = await run(f, ledger, ...start);
  assert.equal(first.status, 'completed');
  assert.equal(first.stack.levels[0].value, '0');
  const calls = f.log.length;
  const wrong = await run(f, ledger, cmd('RANK'));
  assert.equal(wrong.status, 'rejected');
  assert.equal(wrong.error.step, 1);
  assert.equal(wrong.total, 1);
  const replay = await run(f, ledger, ...start);
  assert.equal(replay.status, 'rejected');
  assert.equal(replay.error.code, 'unauthorized');
  assert.equal(f.log.length, calls);
  const fix = await run(f, ledger, cmd('SWAP'), cmd('RANK'));
  assert.equal(fix.status, 'completed');
  assert.deepEqual(fix.steps.map(s => s.step), [1, 2]);
  assert.deepEqual(fix.stack.levels.map(l => l.value), ['2', '0', '7']);
  assert.deepEqual(f.press().slice(3), [encodeCommand('SWAP').keys, encodeCommand('RANK').keys]);
  const progress = ledger.progress();
  assert.deepEqual(progress.steps.map(s => s.step), [1, 2, 3, 4, 5]);
  // The matrix has left the stack after recovery. Task step IDs must still
  // resolve actual levels in both segments.
  assert.deepEqual(progress.receipts, [...first.steps, ...fix.steps].map(({ stack }, i) => ({ step: i + 1, stack })));
  assert.equal(progress.receipts![0].stack.levels[0].type, 'matrix');
  const end = progress.steps[4].expected;
  assert.deepEqual(end, [{ cmd: 'RANK', args: [{ input: 1 }] }, { cmd: 'DET', args: [{ input: 1 }] }, { level: 1 }]);
  assert.deepEqual(progress.snapshot.stack, fix.stack);
  assert.equal(progress.blocked, false);
  assert.equal(f.log.filter(c => c.name === 'lock_input').length, 2);
});

test('Consume input, generation, and print permissions once across segments and report only each new tape segment', async () => {
  const f = await fixture();
  const value = '{2 2}';
  f.state.permit = {
    ...f.state.permit, intent: value + ' 生成随机矩阵并计算行列式，打印结果', maxKeys: 256,
    inputs: [{ value }], generations: ['RANM'],
    prints: [{ kind: 'object', target: { cmd: 'DET', args: [{ cmd: 'RANM', generation: 1, args: [{ input: 1 }] }] } }],
  };
  const size = container(RPL_PROLOG.DOLIST, integer(2), integer(2));
  const paper = { ...f.raw().printer, text: '2', lineCount: 1, rawBase64: Buffer.from('2\r\n').toString('base64'), bytes: 3 };
  f.frames.splice(1, 3, read(f, size), read(f, matrix([2, 2], [1, 2])), f.raw(2, 7),
    { ...f.raw(2, 7), printer: paper }, { ...f.raw(2, 2, 7), printer: paper });
  const ledger = ledgerFor(f);
  assert.equal((await run(f, ledger, { push: value }, cmd('RANM'))).status, 'completed');
  const twice = await run(f, ledger, cmd('DUP'), cmd('RANM'));
  assert.equal(twice.status, 'rejected');
  assert.equal(twice.error.step, 2);
  assert.equal(twice.error.code, 'unauthorized');
  assert.equal((await run(f, ledger, cmd('PR1'))).status, 'rejected');
  const print = await run(f, ledger, cmd('DET'), cmd('PR1'));
  assert.equal(print.status, 'completed');
  assert.deepEqual(print.printer, { available: true, bytes: 3, text: '2' });
  assert.equal((await run(f, ledger, cmd('PR1'))).status, 'rejected');
  const last = await run(f, ledger, cmd('DUP'));
  assert.equal(last.status, 'completed');
  assert.deepEqual(last.printer, { available: true, bytes: 0, text: '' });
  assert.equal(f.press().length, 5);
  assert.equal(ledger.progress().steps.filter(s => s.print).length, 1);
});

test('Equal random matrices from two batches allow only the approved print and no generation or print on retry', async () => {
  const f = await fixture();
  const value = '{2 2}';
  f.state.permit = {
    ...f.state.permit, intent: '保留原栈，第二份样本求行列式', maxKeys: 256,
    inputs: [{ value }], generations: ['RANM', 'RANM'],
    prints: [{ kind: 'object', target: { cmd: 'DET', args: [{ cmd: 'RANM', generation: 2, args: [{ input: 1 }] }] } }],
  };
  // Deliberately reuse identical raw objects. Only the authorized generation
  // number distinguishes these two readings.
  const size = container(RPL_PROLOG.DOLIST, integer(2), integer(2));
  const m = matrix([2, 2], [1, 2]);
  const paper = { ...f.raw().printer, text: '2', lineCount: 1, rawBase64: Buffer.from('2\r\n').toString('base64'), bytes: 3 };
  f.frames.splice(1, 3, read(f, size), read(f, size, size), read(f, m, size), read(f, size, m), read(f, m, m),
    read(f, integer(2), m), { ...read(f, integer(2), m), printer: paper });
  const ledger = ledgerFor(f);
  assert.equal((await run(f, ledger, { push: value }, cmd('DUP'), cmd('RANM'))).status, 'completed');
  const wrong = await run(f, ledger, cmd('DET'), cmd('PR1'));
  assert.equal(wrong.status, 'rejected');
  assert.equal(wrong.error.step, 2);
  assert.equal(wrong.error.code, 'unauthorized');
  assert.equal(f.count(), 3);
  assert.equal((await run(f, ledger, cmd('SWAP'), cmd('RANM'))).status, 'completed');
  assert.equal((await run(f, ledger, cmd('RANM'))).status, 'rejected');
  const printed = await run(f, ledger, cmd('DET'), cmd('PR1'));
  assert.equal(printed.status, 'completed');
  assert.deepEqual(printed.printer, { available: true, bytes: 3, text: '2' });
  assert.equal((await run(f, ledger, cmd('PR1'))).status, 'rejected');
  assert.equal(f.count(), 7);
  assert.deepEqual(ledger.progress().steps.filter(s => s.generation).map(s => s.generation), [1, 2]);
});

test('Concurrent grants, reused approval, and external progress edits cannot replay a confirmed prefix', async () => {
  const f = await fixture();
  const ledger = ledgerFor(f);
  const old = ledger.authorization();
  assert.ok(old);
  const [ok, denied] = await Promise.all([run(f, ledger, operations[0]), run(f, ledger, operations[0])]);
  assert.equal(ok.status, 'completed');
  assert.equal(denied.status, 'rejected');
  const copy = ledger.progress();
  copy.steps.splice(0);
  copy.receipts![0].stack.levels[0].value = '9';
  copy.snapshot.identities.fill('forged');
  copy.snapshot.frame!.pixels.fill(1);
  ok.stack.levels[0].value = '6';
  ok.steps[0].stack!.levels[0].value = '8';
  assert.equal((await f.run([cmd('DUP')], { sequence: old })).status, 'rejected');
  assert.equal((await run(f, ledger, operations[0])).status, 'rejected');
  assert.equal((await run(f, ledger, cmd('DUP'))).status, 'completed');
  assert.equal((await run(f, ledger, cmd('+'))).status, 'completed');
  assert.deepEqual(ledger.progress().steps.map(s => s.op), operations);
  assert.deepEqual(ledger.progress().receipts?.map(r => r.stack.levels[0].value), ['2', '2', '4']);
  assert.deepEqual(f.press(), [['two', 'enter'], ['enter'], ['add']]);
});

test('Segment boundaries preserve task-wide key and verification limits and precise correction locations', async () => {
  const f = await fixture();
  f.state.permit.maxKeys = 3;
  const ledger = ledgerFor(f);
  assert.equal((await run(f, ledger, operations[0])).status, 'completed');
  for (const [steps, code, step] of [
    [operations.slice(1), 'key_budget', 2],
    [Array(MAX_SEQUENCE_STEPS).fill(cmd('DUP')), 'step_budget', null],
  ] as const) {
    const r = await run(f, ledger, ...steps);
    assert.equal(r.status, 'rejected');
    assert.equal(r.error.code, code);
    assert.equal(r.error.step, step);
    assert.equal(ledger.progress().blocked, false);
  }
  assert.equal((await run(f, ledger, operations[1])).status, 'completed');
  assert.deepEqual(f.press(), [['two', 'enter'], ['enter']]);
});

test('Revocation after the first segment ends execution even if revision and budget are restored', async () => {
  for (const change of ['revision', 'ready', 'permit']) {
    const f = await fixture();
    const ledger = ledgerFor(f);
    await run(f, ledger, operations[0]);
    const saved = structuredClone(f.state);
    const late = ledger.authorization();
    if (change === 'revision') f.state.revision = 'round-2';
    if (change === 'ready') f.state.ready = false;
    if (change === 'permit') f.state.permit.maxDepth++;
    const result = await f.run([cmd('DUP')], { sequence: late });
    assert.equal(result.status, 'rejected');
    assert.equal(result.error.code, 'stale_authority');
    Object.assign(f.state, saved);
    assert.equal(ledger.progress().blocked, true);
    assert.equal(ledger.authorization(), undefined);
    assert.equal(f.log.filter(c => c.name === 'lock_input').length, 1);
    assert.deepEqual(f.press(), [['two', 'enter']]);
  }
});

test('Recheck under lock before recovery and preserve the prefix when tape, stack, device, or lock changes', async () => {
  for (const change of ['paper', 'stack', 'sessionID', 'lock']) {
    const f = await fixture();
    const ledger = ledgerFor(f);
    const prior = await run(f, ledger, operations[0]);
    assert.equal(prior.status, 'completed');
    if (change === 'paper') f.frames[1].printer.paperID = 'new';
    if (change === 'stack') f.frames[1] = f.raw(2, 8);
    if (change === 'sessionID') f.frames[1].sessionID = 'change';
    if (change === 'lock') f.transport.handle = async () => { throw Error('失锁'); };
    const result = await run(f, ledger, cmd('DUP'));
    assert.equal(result.status, 'rejected', change);
    assert.equal(ledger.authorization(), undefined);
    const progress = ledger.progress();
    assert.equal(progress.blocked, true);
    assert.equal(progress.steps.length, 1);
    assert.deepEqual(progress.snapshot.stack, prior.stack);
    assert.equal(f.log.filter(c => c.name === 'lock_input').length, 2);
    assert.deepEqual(f.press(), [['two', 'enter']]);
  }
});

test('Interrupted or unacknowledged suffixes retain only confirmed steps as recovery evidence', async () => {
  for (const fail of ['receipt', 'stack', 'release']) {
    const f = await fixture();
    const ledger = ledgerFor(f);
    await run(f, ledger, operations[0]);
    // The suffix first yielded 2,2,7. Its second step may have taken effect or lost the unlock
    // acknowledgment. Retain only the verified first step.
    if (fail === 'stack') f.frames[3] = f.raw(4, 8);
    f.transport.handle = async (...args) => {
      const value = await f.serve(...args);
      if (f.count() === 3 && ((fail === 'receipt' && args[0] === 'press_keys') ||
          (fail === 'release' && args[0] === 'unlock_input'))) throw Error('丢弃回执');
      return value;
    };
    const old = ledger.authorization();
    const result = await f.run(operations.slice(1), { sequence: old });
    assert.equal(result.status, fail === 'stack' ? 'interrupted' : 'unknown');
    assert.equal(result.executed, 1);
    assert.equal(result.error.step, 2);
    const progress = ledger.progress();
    assert.equal(progress.blocked, true);
    assert.deepEqual(progress.steps.map(s => s.op), operations.slice(0, 2));
    assert.deepEqual(progress.receipts?.map(r => [r.step, r.stack.levels.map(l => l.value)]),
      [[1, ['2', '7']], [2, ['2', '2', '7']]]);
    assert.deepEqual(progress.snapshot.stack?.levels.map(l => l.value), ['2', '2', '7']);
    assert.equal(ledger.authorization(), undefined);
    assert.equal((await f.run([cmd('+')], { sequence: old })).status, 'rejected');
    assert.deepEqual(f.press(), [['two', 'enter'], ['enter'], ['add']]);
  }
});

async function lostSecondReceipt() {
  const f = await countedFixture();
  const serve = f.transport.handle;
  f.transport.handle = async (...args) => {
    // Drop only the response after the host pressed the keys and updated the input count.
    const result = await serve(...args);
    if (args[0] === 'press_keys' && f.count() === 2) throw Error('丢失回执');
    return result;
  };
  const observe = () => readSequenceSnapshot(f.context.mcp, { intervalMs: 1, timeoutMs: 600 });
  return { f, observe, initial: await observe() };
}

test('After a lost print receipt, append one verified readback and resume at the next step', async () => {
  const { f, observe, initial } = await lostSecondReceipt();
  f.state.permit.prints = [{ kind: 'object', target: { input: 1 } }];
  const paper = { ...f.raw().printer, text: '2', lineCount: 1, rawBase64: Buffer.from('2\r\n').toString('base64'), bytes: 3 };
  f.frames[2] = { ...f.raw(2, 7), printer: paper };
  f.frames[3] = { ...f.raw(2, 2, 7), printer: paper };
  const ledger = createSequenceLedger(initial, () => f.state);
  const result = await run(f, ledger, operations[0], cmd('PR1'), cmd('DUP'));
  assert.equal(result.status, 'unknown');
  const progress = ledger.progress();
  assert.ok(progress.uncertain);
  assert.deepEqual(progress.receipts, [{ step: 1, stack: result.steps[0].stack }]);
  const record = { initial, progress, trial: f.state, verified: false };
  const fresh = await observe();
  const stale = { ...fresh, device: { ...fresh.device!, lastWriteID: 'other' } };
  assert.equal(restoreSequence(record, stale), undefined);
  const recovered = restoreSequence(record, fresh);
  assert.ok(recovered);
  assert.deepEqual(recovered.receipts, [...progress.receipts, { step: 2, stack: fresh.stack }]);
  assert.equal(progress.receipts.length, 1);
  assert.deepEqual(restoreSequence({ ...record, progress: recovered }, fresh)?.receipts, recovered.receipts);
  // This old checkpoint lacks step 1 readback. Reconciliation may establish only the observed second step.
  const legacy = restoreSequence({ ...record, progress: { ...progress, receipts: undefined } }, fresh);
  assert.deepEqual(legacy?.receipts, [{ step: 2, stack: fresh.stack }]);
  const resumed = createSequenceLedger(initial, () => f.state, recovered);
  const last = await run(f, resumed, cmd('DUP'));
  assert.equal(last.status, 'completed');
  assert.deepEqual(resumed.progress().receipts, [...recovered.receipts, { step: 3, stack: last.stack }]);
  assert.deepEqual(f.press(), [['two', 'enter'], encodeCommand('PR1').keys, ['enter']]);
});

test('Reconcile lost generation with fresh evidence and keep the popped matrix distinct from its original dimensions', async () => {
  const { f, observe, initial } = await lostSecondReceipt();
  const value = '{2 2}';
  f.state.permit = { ...f.state.permit, inputs: [{ value }], generations: ['RANM'], maxKeys: 256 };
  f.frames[1] = read(f, container(RPL_PROLOG.DOLIST, integer(2), integer(2)));
  f.frames[2] = read(f, matrix([2, 2], [1, 2]));
  f.frames[3] = f.raw(2, 7);
  const ledger = createSequenceLedger(initial, () => f.state);
  const first = await run(f, ledger, { push: value }, cmd('RANM'), cmd('DET'));
  assert.equal(first.status, 'unknown');
  const progress = ledger.progress();
  assert.equal(progress.receipts?.length, 1);
  const fresh = await observe();
  const recovered = restoreSequence({ initial, progress, trial: f.state, verified: false }, fresh);
  assert.ok(recovered);
  const resumed = createSequenceLedger(initial, () => f.state, recovered);
  assert.equal((await run(f, resumed, cmd('DET'))).status, 'completed');
  const receipts = resumed.progress().receipts!;
  assert.deepEqual(receipts.map(r => [r.step, r.stack.levels[0].type]), [[1, 'list'], [2, 'matrix'], [3, 'integer']]);
  assert.deepEqual(receipts[1].stack, fresh.stack);
  assert.deepEqual(f.press().slice(1), [encodeCommand('RANM').keys, encodeCommand('DET').keys]);
});

test('Cross-segment checks use approved identities and observed objects and reject same-type substitutions for copies', async () => {
  const f = await fixture();
  f.state.permit.stack = [{ level: 1, identity: f.initial.identities[0], access: 'read' }];
  f.frames.splice(1, 3, f.raw(7, 7), f.raw(7, 7, 7), f.raw(7, 8, 7, 7));
  const ledger = ledgerFor(f);
  assert.equal((await run(f, ledger, cmd('DUP'))).status, 'completed');
  assert.equal((await run(f, ledger, cmd('DUP'))).status, 'completed');
  const result = await run(f, ledger, cmd('DUP'));
  assert.equal(result.status, 'interrupted');
  assert.equal(result.error.code, 'stack_mismatch');
  assert.equal(ledger.progress().blocked, true);
  assert.deepEqual(ledger.progress().steps.at(-1)!.expected, [{ level: 1 }, { level: 1 }, { level: 1 }]);
});

test('Require continuous batch IDs and key-down counts and keep only the attempted step after receipt loss', async () => {
  for (const mode of ['normal', 'extra', 'other', 'lost']) {
    const f = await fixture();
    let inputRevision = 8;
    let lastWriteID: string | undefined;
    f.initial.device!.inputRevision = inputRevision;
    const ids = new Set<string>();
    f.transport.handle = async (name, args, signal) => {
      const result = await f.serve(name, args, signal);
      if (name === 'read_stack_snapshot') return { ...result as object, inputRevision,
        ...(lastWriteID && { lastWriteID }) };
      if (name === 'press_keys') {
        assert.ok(typeof args.writeID === 'string' && !ids.has(args.writeID));
        ids.add(args.writeID);
        inputRevision += (args.keys as string[]).length;
        lastWriteID = args.writeID;
        if (ids.size === 2) {
          if (mode === 'other') lastWriteID = 'other';
          if (mode === 'extra') inputRevision++;
          if (mode === 'lost') throw Error('断线');
        }
      }
      return result;
    };
    const ledger = ledgerFor(f);
    const result = await run(f, ledger, ...operations);
    assert.equal(result.status, mode === 'normal' ? 'completed' : 'unknown');
    assert.equal(ids.size, mode === 'normal' ? 3 : 2);
    const progress = ledger.progress();
    assert.equal(progress.steps.length, mode === 'normal' ? 3 : 1);
    assert.equal(!!progress.uncertain, mode === 'lost');
    if (mode === 'lost') {
      assert.equal(progress.uncertain!.writeID, lastWriteID);
      assert.equal(progress.uncertain!.step.step, 2);
      assert.equal(progress.uncertain!.attempted.steps.length, 1);
      assert.equal(progress.uncertain!.attempted.steps[0].step, 1);
      assert.equal(createSequenceLedger(f.initial, () => f.state, progress).authorization(), undefined);
    }
    assert.doesNotMatch(JSON.stringify(result), /writeID|lastWriteID|inputRevision/);
  }
});
