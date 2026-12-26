import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizeSequence } from '../src/sequence/execute.js';
import { sequenceTool } from '../src/sequence/input.js';
import { createToolExecutor } from '../src/tool-executor.js';
import { capabilities, fixture } from './sequence-host.js';

test('Expose only the authorized sequence tool without raw key or lock fallbacks when host support is missing', async () => {
  const f = await fixture();
  assert.deepEqual(f.registered.tools, [sequenceTool]);
  for (const { name } of capabilities.filter(t => t.name !== 'execute_sequence')) {
    await assert.rejects(f.registered.execute({ id: 'fake', name, arguments: {} }), /tool is unavailable/);
  }
  const empty = createToolExecutor(capabilities, { ...f.context, sequence: undefined });
  assert.deepEqual(empty.tools, []);
  const missing = createToolExecutor(capabilities.filter(t => t.name !== 'read_stack_snapshot'), f.context);
  assert.deepEqual(missing.tools, []);
  await assert.rejects(missing.execute({ id: 'fake', name: 'execute_sequence', arguments: {} }));
  for (const extra of [{ token: 'x' }, { sessionID: 'X' }, { permit: f.state.permit }, { timeoutMs: 1000 }]) {
    const reply = await f.registered.execute({ id: 'fake', name: 'execute_sequence',
      arguments: { steps: [{ push: '2' }], ...extra } }) as { result: { status: string } };
    assert.equal(reply.result.status, 'rejected');
  }
  assert.deepEqual(f.log, []);
});

test('Reject invalid final steps, unauthorized values, and expired revisions before locking or contacting the device', async () => {
  const f = await fixture();
  for (const last of [{ cmd: 'DROP2' }, { cmd: 'PR1' }, { cmd: 'RANM' }, { keys: ['mode'] }]) {
    const result = await f.run([{ push: '2' }, last]);
    assert.equal(result.status, 'rejected');
    assert.equal(result.error.step, 2);
  }
  f.state.revision = 'round-2';
  assert.equal((await f.run()).status, 'rejected');
  assert.deepEqual(f.log, []);
});

test('Check two full snapshots per step and prevent duplicate input on replay or concurrent device use', async () => {
  const f = await fixture();
  const [result, duplicate, busy] = await Promise.all([f.run(), f.run(), f.run(undefined, { sequence: f.authorization() })]);
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.steps.map(s => s.stack?.levels.map(v => v.value)), [['2', '7'], ['2', '2', '7'], ['4', '7']]);
  assert.equal(duplicate.status, 'rejected');
  assert.equal(busy.status, 'rejected');
  assert.equal(busy.error.code, 'device_busy');
  assert.equal((await f.run()).status, 'rejected');
  assert.deepEqual(f.press(), [['two', 'enter'], ['enter'], ['add']]);
  assert.deepEqual(f.keys, f.press().flat());
  let snapshots = 0;
  for (const { name, args } of f.log) {
    if (name === 'read_stack_snapshot') snapshots++;
    if (name === 'press_keys') {
      assert.equal(snapshots, 2);
      snapshots = 0;
      assert.equal(args.sessionID, f.initial.device?.sessionID);
    }
    if (['press_keys', 'cancel', 'unlock_input', 'read_stack_snapshot'].includes(name)) {
      assert.equal(args.token, 'local-only');
    }
  }
  assert.equal(snapshots, 2);
  assert.deepEqual(f.log.slice(-2).map(c => c.name), ['cancel', 'unlock_input']);
  assert.doesNotMatch(JSON.stringify(result), /local-only|sessionID|rawBase64|nibblesBase64/);
});

test('Recheck the session, grant, display, tape, old stack, revision, and modifiers under lock before any key', async () => {
  for (const change of ['model', 'rom', 'sessionID', 'owner', 'revision', 'permit', 'screen', 'paper', 'stack', 'shift']) {
    const f = await fixture();
    const first = f.frames[0];
    switch (change) {
      case 'model': first.model = 'HP48GX'; break;
      case 'rom': first.rom = '2.10'; break;
      case 'sessionID': first.sessionID = 'replaced'; break;
      case 'owner': first.ownerVerified = false; break;
      case 'revision': case 'permit':
        f.transport.handle = async (...args) => {
          if (change === 'revision') f.state.revision = 'round-3';
          else f.state.permit.maxKeys = 1;
          return f.serve(...args);
        };
        break;
      case 'screen': first.display.pixelsBase64 = Buffer.alloc(131 * 80, 1).toString('base64'); break;
      case 'paper': first.printer.paperID = 'replaced'; break;
      case 'stack': f.frames[0] = f.raw(8); break;
      case 'shift': first.modifiers = 1; break;
    }
    const result = await f.run();
    assert.equal(result.status, 'rejected', change);
    assert.deepEqual(f.press(), [], change);
    assert.deepEqual(f.log.slice(-2).map(c => c.name), ['cancel', 'unlock_input']);
  }
});


test('Partial or corrupt receipts retain only the trusted prefix and never trigger replay even after visible effects', async () => {
  for (const [receipt, sent, code, keys] of [
    [{ accepted: [], rejected: [], cancelled: true }, false, 'press_cancelled', []],
    [{ accepted: ['two'], rejected: [], cancelled: false }, true, 'partial_press', ['two']],
    [{ accepted: ['two', 'enter'], rejected: [], cancelled: true }, true, 'press_cancelled', ['two', 'enter']],
    [{ accepted: ['enter'], rejected: [], cancelled: false }, null, 'invalid_receipt', []],
    [undefined, null, 'receipt_lost', []],
  ] as const) {
    const f = await fixture();
    f.transport.handle = async (...args) => {
      if (args[0] !== 'press_keys') return f.serve(...args);
      if (sent !== false) await f.serve(...args);
      if (!receipt) throw Error('宿主已执行但连接丢失');
      return receipt;
    };
    const r = await f.run();
    assert.equal(r.status, sent === null ? 'unknown' : 'interrupted');
    assert.equal(r.error.code, code);
    assert.equal(r.error.inputSent, sent);
    assert.equal(r.executed, 0);
    assert.equal(r.steps.length, sent === false ? 0 : 1);
    assert.equal(r.stack?.levels[0].value, sent === false ? '7' : '2');
    assert.deepEqual(f.keys, keys);
    assert.equal((await f.run()).status, 'rejected');
    assert.deepEqual(f.press(), [['two', 'enter']]);
    assert.deepEqual(f.log.slice(-2).map(c => c.name), ['cancel', 'unlock_input']);
  }
});

test('Stop the suffix on a dialog, device change, lock loss, leftover shift, displaced stack, or tape change', async () => {
  for (const [change, code] of [
    ['dialog', 'not_main_stack'], ['sessionID', 'device_changed'], ['shift', 'modifier_pending'],
    ['owner', 'device_changed'], ['stack', 'stack_mismatch'], ['paper', 'paper_mismatch'],
    ['shutdown', 'device_unavailable'], ['busy', 'busy'], ['lock', 'lock_lost'],
    ['permission', 'stale_authority'], ['read', 'read_failed'],
  ]) {
    const f = await fixture();
    const next = f.frames[1];
    switch (change) {
      case 'dialog': next.display.text = next.display.text.replace('1: 999', '1: 999\nError:'); break;
      case 'sessionID': next.sessionID = 'replaced'; break;
      case 'owner': next.ownerVerified = false; break;
      case 'shift': next.modifiers = 4; break;
      case 'stack': f.frames[1] = f.raw(2, 8); break;
      case 'paper': next.printer.paperID = 'replaced'; break;
      default:
        f.transport.handle = async (...args) => {
          const value = await f.serve(...args);
          if (f.count() && args[0] === 'get_status') {
            if (change === 'read') throw Error('读回断线');
            if (change === 'permission') f.state.ready = false;
            if (change === 'lock') return { ...value as object, inputLocked: false };
            if (change === 'shutdown') return { ...value as object, shutdown: true };
            if (change === 'busy') return { ...value as object, heldKeys: ['two'] };
          }
          return value;
        };
    }
    const result = await f.run(undefined, { readTimeoutMs: 425 });
    assert.ok(result.status === 'interrupted' || result.status === 'unknown', change);
    assert.equal(result.error.code, code, change);
    assert.equal(result.error.inputSent, true);
    assert.equal(result.executed, 0);
    assert.deepEqual(f.press(), [['two', 'enter']]);
    assert.deepEqual(f.log.slice(-2).map(c => c.name), ['cancel', 'unlock_input']);
    if (['sessionID', 'owner', 'shutdown', 'lock', 'busy', 'read'].includes(change)) {
      assert.equal(result.stack, null);
      assert.equal(result.display, null);
    }
  }
});


test('Revocation after a verified step reports the next step unsent without fabricating readback', async () => {
  const f = await fixture();
  let checked = false;
  const sequence = authorizeSequence(f.initial, () => {
    // Check once after the first readback and again before the next write.
    if (f.count()) {
      if (checked) return;
      checked = true;
    }
    return f.state;
  });
  const r = await f.run(undefined, { sequence });
  assert.equal(r.status, 'interrupted');
  assert.equal(r.executed, 1);
  assert.equal(r.error.step, 2);
  assert.equal(r.error.inputSent, false);
  assert.equal(r.steps.length, 1);
  assert.deepEqual(r.stack, r.steps[0].stack);
  assert.deepEqual(f.press(), [['two', 'enter']]);
});

test('Skip potentially stale snapshots after losing a receipt without confirmation that input has stopped', async () => {
  const f = await fixture();
  f.transport.handle = async (...args) => {
    if (args[0] === 'press_keys') throw Error('网络延迟');
    if (args[0] === 'cancel') return { ok: true };
    return f.serve(...args);
  };
  const r = await f.run();
  assert.equal(r.status, 'unknown');
  assert.equal(r.error.inputSent, null);
  assert.equal(r.stack, null);
  assert.equal(r.display, null);
  assert.deepEqual(f.log.slice(-4).map(c => c.name), ['press_keys', 'cancel', 'cancel', 'unlock_input']);
  assert.ok(f.log.filter(c => c.name === 'cancel').every(c => c.args.stopInput === true));
});
