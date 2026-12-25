import assert from 'node:assert/strict';
import test from 'node:test';
import { RPL_PROLOG } from '@mac50g/shared';
import { encodeCommand } from '../src/sequence/command.js';
import { createSequenceLedger, type SequenceLedger } from '../src/sequence/ledger.js';
import { MAX_SEQUENCE_STEPS } from '../src/sequence/input.js';
import { fixture, operations } from './sequence-host.js';
import { integer, sample } from './sequence-sample.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;
const cmd = (cmd: string) => ({ cmd });
const ledgerFor = (f: Fixture) => createSequenceLedger(f.initial, () => f.state);
const run = (f: Fixture, ledger: SequenceLedger, ...steps: unknown[]) =>
  f.run(steps, { sequence: ledger.authorization() });

// 模拟快照也必须通过生产解码器，避免测试靠替换读回文本绕开对象身份。
const nibbles = (n: number) => Buffer.from(Array.from({ length: 5 }, (_, i) => (n >> (4 * i)) & 15));
const container = (prolog: number, ...items: string[]) =>
  Buffer.concat([nibbles(prolog), ...items.map(s => Buffer.from(s, 'base64')), nibbles(RPL_PROLOG.SEMI)]).toString('base64');
const matrix = (...rows: number[][]) =>
  container(RPL_PROLOG.DOMATRIX, ...rows.map(row => container(RPL_PROLOG.DOMATRIX, ...row.map(integer))));
const read = (f: Fixture, ...items: string[]) => ({ ...f.raw(), ...sample([...items, integer(7)]) });

test('Q12 三步后只提交剩余 SWAP、RANK，错误位置按本段报告，依赖保留原矩阵身份', async () => {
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
  const end = progress.steps[4].expected;
  assert.deepEqual(end, [{ cmd: 'RANK', args: [{ input: 1 }] }, { cmd: 'DET', args: [{ input: 1 }] }, { level: 1 }]);
  assert.deepEqual(progress.snapshot.stack, fix.stack);
  assert.equal(progress.blocked, false);
  assert.equal(f.log.filter(c => c.name === 'lock_input').length, 2);
});

test('跨段只消费一次原始输入、随机和打印许可，后续只报告本段纸带增量', async () => {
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

test('同一尺寸分两次生成相同矩阵，只能打印获准批次的结果，重试不追加生成或打印', async () => {
  const f = await fixture();
  const value = '{2 2}';
  f.state.permit = {
    ...f.state.permit, intent: '保留原栈，第二份样本求行列式', maxKeys: 256,
    inputs: [{ value }], generations: ['RANM', 'RANM'],
    prints: [{ kind: 'object', target: { cmd: 'DET', args: [{ cmd: 'RANM', generation: 2, args: [{ input: 1 }] }] } }],
  };
  // 两次读回故意使用相同的原始对象，只有授权里的生成序号可以区分。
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

test('并发签发、复用旧授权、修改外部进度均无法重新执行已确认前缀', async () => {
  const f = await fixture();
  const ledger = ledgerFor(f);
  const old = ledger.authorization();
  assert.ok(old);
  const [ok, denied] = await Promise.all([run(f, ledger, operations[0]), run(f, ledger, operations[0])]);
  assert.equal(ok.status, 'completed');
  assert.equal(denied.status, 'rejected');
  const copy = ledger.progress();
  copy.steps.splice(0);
  copy.snapshot.identities.fill('forged');
  copy.snapshot.frame!.pixels.fill(1);
  ok.stack.levels[0].value = '6';
  assert.equal((await f.run([cmd('DUP')], { sequence: old })).status, 'rejected');
  assert.equal((await run(f, ledger, operations[0])).status, 'rejected');
  assert.equal((await run(f, ledger, cmd('DUP'))).status, 'completed');
  assert.equal((await run(f, ledger, cmd('+'))).status, 'completed');
  assert.deepEqual(ledger.progress().steps.map(s => s.op), operations);
  assert.deepEqual(f.press(), [['two', 'enter'], ['enter'], ['add']]);
});

test('序列拆段不能绕过整题按键与核验预算，步骤边界仍可定位修订', async () => {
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

test('首段完成后任务撤销即终止，授权版本、额度恢复也不能复用旧句柄', async () => {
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

test('补救前重新落锁读回，换纸、换栈、换机或失锁后禁止重试，已确认前缀不受污染', async () => {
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

test('后缀执行中断与回执丢失保留确认前缀，失败步骤和未执行后缀不升格为补救现场', async () => {
  for (const fail of ['receipt', 'stack', 'release']) {
    const f = await fixture();
    const ledger = ledgerFor(f);
    await run(f, ledger, operations[0]);
    // 新段首步实测 2,2,7，第二步可能已生效或未能确认解锁。只能保留实测到的第一步。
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
    assert.deepEqual(progress.snapshot.stack?.levels.map(l => l.value), ['2', '2', '7']);
    assert.equal(ledger.authorization(), undefined);
    assert.equal((await f.run([cmd('+')], { sequence: old })).status, 'rejected');
    assert.deepEqual(f.press(), [['two', 'enter'], ['enter'], ['add']]);
  }
});

test('跨段身份校验沿用授权旧层和步骤实测身份，不能用同类别的其他对象替换副本', async () => {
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

test('批次标识与实际按下计数都须连续，丢回执只保存尝试的一步', async () => {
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
