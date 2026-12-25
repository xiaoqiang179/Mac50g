import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { encodeCommand } from '../src/sequence/command.js';
import { sequenceDelivery } from '../src/sequence/delivery.js';
import { MAX_RESULT_BYTES, startEvidence } from '../src/sequence/evidence.js';
import type { SequenceAuthority } from '../src/sequence/permissions.js';
import { preflightSequence } from '../src/sequence/preflight.js';
import type { SequenceObservation } from '../src/sequence/readback.js';
import { integer, observe, sample } from './sequence-sample.js';

function prepare(before: SequenceObservation, steps: unknown[], extra: Partial<SequenceAuthority> = {}) {
  const header = "RAD XYZ DEC R= 'X'";
  const prepared = preflightSequence({ steps }, {
    intent: '输入 2 计算', inputs: [{ value: '2', source: { kind: 'user', start: 3, text: '2' } }],
    maxKeys: 256, maxDepth: 300, maxElements: 1024, ...extra,
  }, { model: 'HP50g', rom: '2.15', header, ready: true, stack: before.stack!, identities: before.identities });
  assert.ok('steps' in prepared, JSON.stringify(prepared));
  return prepared;
}

const ops = [{ push: '2' }, { cmd: 'DUP' }, { cmd: '+' }];
async function setup(steps: unknown[] = ops, extra?: Partial<SequenceAuthority>) {
  const initial = await observe(sample([integer(7)]));
  const plan = prepare(initial, steps, extra);
  const evidence = startEvidence(plan, initial);
  assert.ok('record' in evidence);
  return evidence;
}

function stack(...values: number[]) { return observe(sample(values.map(integer))); }

test('屏幕授权只覆盖原始画面，已知改变目标的 ALPHA 路径在首键前停止', async () => {
  const initial = await stack(7);
  const identity = createHash('sha256').update(initial.frame!.pixels).digest('hex');
  for (const op of [{ cmd: 'PRLCD' }, { keys: encodeCommand('PRLCD').keys }]) {
    const plan = preflightSequence({ steps: [op] }, {
      intent: '打印屏幕', inputs: [], prints: [{ kind: 'screen', identity }],
      maxDepth: 10, maxElements: 100, maxKeys: 256,
    }, {
      model: 'HP50g', rom: '2.15', ready: true, header: "RAD XYZ DEC R= 'X'",
      stack: initial.stack!, identities: initial.identities, screenIdentity: identity,
    });
    assert.ok('steps' in plan);
    const reply = startEvidence(plan, initial);
    assert.ok('result' in reply && reply.result.status === 'rejected');
    assert.equal(reply.result.error.code, 'screen_target_changed');
    assert.equal(reply.result.error.inputSent, false);
    assert.equal(reply.result.steps.length, 0);
  }
});

test('逐步回执及最终附件均来自各自现场，不外泄原始层、历史纸带或授权表', async () => {
  const evidence = await setup();
  const a = await stack(2, 7), b = await stack(2, 2, 7), c = await stack(4, 7);
  assert.equal(evidence.record(a), undefined);
  assert.equal(evidence.record(b), undefined);
  const reply = evidence.record(c)!;
  assert.equal(reply.result.status, 'completed');
  assert.deepEqual(reply.result.steps.map(s => s.stack), [a.stack, b.stack, c.stack]);
  assert.deepEqual(reply.result.printer, { available: true, text: '', bytes: 0 });
  assert.deepEqual(reply.lcd, c.frame?.lcd);
  const { message, event } = sequenceDelivery('test', { steps: ops }, reply);
  assert.doesNotMatch(JSON.stringify([message, event]), /nibbles|rawBase64|pixelsBase64|identities|paperID|source/);
  assert.throws(() => evidence.record(c));
});

test('错值、未复制、同深换底和重复退格只生效一次，保留实际失败步骤并停止', async () => {
  for (const bad of [await stack(3, 7), await stack(2, 8), await stack(2)]) {
    const evidence = await setup();
    const { result } = evidence.record(bad)!;
    assert.equal(result.status, 'interrupted');
    assert.equal(result.error.code, 'stack_mismatch');
    assert.equal(result.executed, 0);
    assert.deepEqual(result.steps, [{ step: 1, op: ops[0], stack: bad.stack }]);
    assert.throws(() => evidence.record(bad));
  }
  for (const bad of [await stack(2, 7), await stack(2, 3, 7)]) {
    const evidence = await setup();
    evidence.record(await stack(2, 7));
    assert.equal(evidence.record(bad)!.result.executed, 1);
  }
  const evidence = await setup([...ops.slice(0, 2), { keys: ['backspace', 'backspace'] }]);
  evidence.record(await stack(2, 7));
  evidence.record(await stack(2, 2, 7));
  assert.equal(evidence.record(await stack(2, 7))!.result.executed, 2);
});

test('失联、缺层、取消和错误弹窗分清已确认前缀、实际尝试和未发键后缀', async () => {
  const first = await stack(2, 7);
  for (const inputSent of [null, false] as const) {
    const evidence = await setup();
    evidence.record(first);
    const { result, lcd } = evidence.stop('stopped', '测试停止', inputSent);
    assert.ok(result.status === 'interrupted' || result.status === 'unknown');
    assert.equal(result.status, inputSent === null ? 'unknown' : 'interrupted');
    assert.equal(result.error.step, 2);
    assert.equal(result.executed, 1);
    assert.equal(result.steps.length, inputSent === null ? 2 : 1);
    assert.deepEqual(result.stack, inputSent === null ? null : first.stack);
    assert.deepEqual(lcd, inputSent === null ? null : first.frame?.lcd);
  }
  for (const popup of [false, true]) {
    const evidence = await setup();
    evidence.record(first);
    const raw = sample([integer(3)]);
    if (popup) raw.display.text = raw.display.text.replace('2:', '2: ! RANK Error:');
    else raw.levels = [];
    const { result, lcd } = evidence.record(await observe(raw))!;
    assert.equal(result.status, popup ? 'interrupted' : 'unknown');
    assert.equal(result.executed, 1);
    assert.equal(result.stack, null);
    assert.equal(result.steps[1].stack, null);
    assert.equal(lcd?.data, raw.display.pngBase64);
  }
});

async function printed(count: number, value = 2, paperID = 'test') {
  const raw = sample([integer(value), integer(7)]);
  const bytes = Buffer.from('2\r\n'.repeat(count));
  raw.printer = { ...raw.printer, paperID, bytes: bytes.length, rawBase64: bytes.toString('base64'),
    lineCount: count, text: Array(count).fill('2').join('\n') };
  return observe(raw);
}

test('两次同值 PR1 分别核验，不能借旧纸带、换纸、额外份数或打印后换栈报成功', async () => {
  const steps = [{ push: '2' }, { cmd: 'PR1' }, { cmd: 'PR1' }];
  const grant = { kind: 'object' as const, target: { input: 1 } };
  for (const last of [await printed(2), await printed(1), await printed(3), await printed(2, 3), await printed(2, 2, 'new')]) {
    const evidence = await setup(steps, { intent: '输入 2 并打印两份', prints: [grant, grant] });
    assert.equal(evidence.record(await printed(0)), undefined);
    assert.equal(evidence.record(await printed(1)), undefined);
    const { result } = evidence.record(last)!;
    if (last.paper!.paperID === 'new') assert.equal(result.printer?.available, false);
    if (last.paper!.paperID === 'test' && last.paper!.bytes === 6 && last.stack!.levels[0].value === '2') {
      assert.equal(result.status, 'completed');
      assert.deepEqual(result.printer, { available: true, text: '2\n2', bytes: 6 });
    } else {
      assert.equal(result.executed, 2);
      assert.notEqual(result.status, 'completed');
    }
  }
  const extra = await setup();
  assert.equal(extra.record(await printed(1))!.result.status, 'unknown');
});

test('起始身份、纸带或预算不符必须事先拒绝，实际超额保留已取得的证据', async () => {
  const initial = await stack(7);
  const plan = prepare(initial, ops);
  for (const changed of [{ identities: ['changed'] }, { paper: null }, { frame: null }]) {
    const reply = startEvidence(plan, { ...initial, ...changed });
    assert.ok('result' in reply);
    assert.equal(reply.result.status, 'rejected');
  }
  const before = await stack(...Array(200).fill(7));
  const reply = startEvidence(prepare(before, [ops[0], ...Array(9).fill(ops[1])]), before);
  assert.ok('result' in reply && reply.result.status === 'rejected');
  assert.equal(reply.result.error.code, 'evidence_budget');
  const run = await setup();
  run.record(await stack(2, 7));
  run.record(await stack(2, 2, 7));
  const large = await stack(4, 7);
  large.stack!.levels[0].value = '9'.repeat(MAX_RESULT_BYTES);
  const stopped = run.record(large)!.result;
  assert.equal(stopped.status, 'interrupted');
  assert.equal(stopped.error.code, 'evidence_budget');
  assert.deepEqual(stopped.stack, large.stack);
});

test('模式在同深同值下切换也中止，不能用屏幕投影补写正确值', async () => {
  const raw = sample([integer(2), integer(7)]);
  raw.display.text = raw.display.text.replace('RAD', 'DEG');
  const initial = await stack(7);
  const changed = await observe(raw);
  const evidence = await setup();
  const result = evidence.record(changed)!.result;
  assert.equal(result.status, 'interrupted');
  assert.equal(result.executed, 0);
  const plan = prepare(initial, ops);
  const stale = startEvidence(plan, { ...initial, frame: changed.frame });
  assert.ok('result' in stale && stale.result.status === 'rejected');
});

test('复制后的已知原始大小超限，先于下一步停下，保留已确认步骤', async () => {
  const evidence = await setup();
  const first = await stack(2, 7);
  first.nibbleCounts[0] = 140000;
  const result = evidence.record(first)!.result;
  assert.equal(result.status, 'interrupted');
  assert.equal(result.error.inputSent, false);
  assert.equal(result.error.step, 2);
  assert.equal(result.executed, 1);
  assert.equal(result.steps.length, 1);
  assert.deepEqual(result.stack, first.stack);
});

test('超过浮点安全精度的整数逐位核对，实数等价写法保留精度，名称不能顶替运算结果', async () => {
  for (const [value, actual, kind, ok] of [
    ['900719925474099312345', '900719925474099312346', 'integer', false],
    ['1.230E-10', '0.000000000123', 'real', true],
    ['1.230E-10', '0.0000000001231', 'real', false],
    ['(3.0,-2.5)', '(3,-2.5)', 'complex', true],
    ['[[1 2][3 4]]', '[[1 2 3 4]]', 'matrix', false],
    ["'X/(2*3)'", "'X/2*3'", 'algebraic', false],
  ] as const) {
    const e = await setup([{ push: value }], {
      intent: '输入 ' + value, inputs: [{ value, source: { kind: 'user', text: value, start: 3 } }],
    });
    const data = await stack(2, 7);
    data.stack!.levels[0] = { level: 1, type: kind, value: actual };
    assert.equal(e.record(data)?.result.status === 'completed', ok, value);
  }
  const evidence = await setup();
  evidence.record(await stack(2, 7));
  evidence.record(await stack(2, 2, 7));
  const changed = await stack(4, 7);
  changed.stack!.levels[0] = { level: 1, type: 'name', value: "'ADD'" };
  assert.equal(evidence.record(changed)!.result.status, 'interrupted');
});
