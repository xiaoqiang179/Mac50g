import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fixture, operations } from './sequence-host.js';

const cancel = { name: 'cancel', args: { token: 'local-only', stopInput: true } };
const unlock = { name: 'unlock_input', args: { token: 'local-only' } };

test('Skip input locking for an already cancelled task', async () => {
  const f = await fixture();
  f.controller.abort();
  const result = await f.run();
  assert.equal(result.status, 'rejected');
  assert.equal(result.error.code, 'cancelled');
  assert.deepEqual(f.log, []);
});

test('A disconnect after locking without a token permits neither blind unlock nor replay', async () => {
  const f = await fixture();
  f.transport.handle = async (...args) => {
    const reply = await f.serve(...args);
    if (args[0] === 'lock_input') throw Error('加锁回执丢失');
    return reply;
  };
  const result = await f.run();
  assert.equal(result.status, 'rejected');
  assert.equal(result.error.code, 'lock_failed');
  assert.equal(result.error.inputSent, false);
  const replay = await f.run();
  assert.equal(replay.status, 'rejected');
  assert.equal(replay.error.code, 'stale_authority');
  assert.deepEqual(f.log.map(c => c.name), ['lock_input']);
});

// The host processed the request but ignored the signal. A late receipt can only release the lock, never
// resume or add key records.
const phases = [
  { label: 'Acquiring the lock', tool: 'lock_input', writes: 0 },
  { label: 'Initial snapshot', tool: 'read_stack_snapshot', writes: 0 },
  { label: 'Sending keys for step 2', tool: 'press_keys', writes: 2 },
  { label: 'Snapshot after the write at step 2', tool: 'read_stack_snapshot', writes: 2 },
];

for (const reason of ['cancelled', 'timeout']) {
  test(`${reason === 'cancelled' ? 'Cancellation' : 'Timeout'} permits only cleanup on a blocked host`, { concurrency: true }, async t => {
    await Promise.all(phases.map(({ label, tool, writes }) => t.test(label, { timeout: 5000 }, async () => {
      const f = await fixture();
      let resume!: () => void;
      const blocked = new Promise<void>(resolve => { resume = resolve; });
      let cut = 0;
      let signal: AbortSignal | undefined;
      f.transport.handle = async (name, args, stop) => {
        const reply = await f.serve(name, args, stop);
        if (name === tool && f.count() === writes && !cut) {
          cut = f.log.length;
          signal = stop;
          if (reason === 'cancelled') f.controller.abort();
          await blocked;
        }
        return reply;
      };

      // Give each read longer than the whole turn so the test exercises the task deadline.
      const result = await f.run(operations, { timeoutMs: 1500, readTimeoutMs: 3000 });
      assert.ok(cut, 'Expected to reach the specified blocking point');
      assert.equal(f.controller.signal.aborted, reason === 'cancelled');
      if (tool !== 'lock_input') assert.equal(signal?.aborted, true);
      assert.deepEqual(f.log.slice(cut), tool === 'lock_input' ? [] : [cancel, unlock]);
      assert.ok('error' in result);
      assert.equal(result.error.code, reason);
      assert.equal(result.stack, null);
      assert.equal(result.display, null);
      if (!writes) {
        assert.equal(result.status, 'rejected');
        assert.equal(result.error.inputSent, false);
        assert.deepEqual(result.steps, []);
      } else {
        assert.equal(result.status, 'unknown');
        assert.equal(result.executed, 1);
        assert.equal(result.error.step, 2);
        assert.equal(result.error.inputSent, tool === 'press_keys' ? null : true);
        assert.deepEqual(result.steps[0].stack?.levels.map(l => l.value), ['2', '7']);
        assert.equal(result.steps[1].stack, null);
        assert.equal(result.printer?.available, false);
      }

      resume();
      await nextTurn();
      const replay = await f.run(operations, { signal: undefined });
      assert.equal(replay.status, 'rejected');
      assert.equal(replay.error.code, 'stale_authority');
      assert.deepEqual(f.log.slice(cut), tool === 'lock_input' ? [unlock] : [cancel, unlock]);
      assert.deepEqual(f.press(), writes ? [['two', 'enter'], ['enter']] : []);
      assert.deepEqual(f.keys, f.press().slice(0, tool === 'press_keys' ? 1 : writes).flat());
    })));
  });
}

test('Cancellation after queuing keys still attempts unlock and preserves the abort reason despite cleanup failure', async () => {
  const f = await fixture();
  f.transport.handle = async (...args) => {
    const reply = await f.serve(...args);
    // Let the receipt reach the executor through the promise chain, then abort while waiting for the
    // keyboard queue to drain.
    if (args[0] === 'press_keys') setImmediate(() => f.controller.abort());
    if (args[0] === 'cancel') throw Error('取消回执丢失');
    if (args[0] === 'unlock_input') return { ok: false, locked: true };
    return reply;
  };
  const result = await f.run();
  assert.equal(result.status, 'unknown');
  assert.equal(result.error.code, 'cancelled');
  assert.equal(result.error.inputSent, true);
  assert.deepEqual(result.steps, [{ step: 1, op: operations[0], stack: null }]);
  assert.deepEqual(f.keys, ['two', 'enter']);
  assert.equal(f.log.at(-3)?.name, 'press_keys');
  assert.deepEqual(f.log.slice(-2), [cancel, unlock]);
});

test('Missing final unlock receipt retains complete readback and prevents replay of the same grant', { timeout: 5000 }, async () => {
  const f = await fixture();
  let competing = '';
  f.transport.handle = async (...args) => {
    const reply = await f.serve(...args);
    if (args[0] !== 'unlock_input') return reply;
    // Keep exclusive access while unlocking. A second grant must wait until cleanup finishes.
    f.transport.handle = f.serve;
    const other = await f.run(operations, { sequence: f.authorization() });
    competing = other.status === 'rejected' ? other.error.code : other.status;
    return new Promise(() => {});
  };
  const result = await f.run();
  assert.equal(competing, 'device_busy');
  assert.equal(result.status, 'unknown');
  assert.equal(result.error.code, 'release_unknown');
  assert.equal(result.error.inputSent, true);
  assert.equal(result.error.step, 3);
  assert.equal(result.executed, 2);
  assert.deepEqual(result.steps.map(s => s.stack?.levels.map(l => l.value)), [['2', '7'], ['2', '2', '7'], ['4', '7']]);
  assert.deepEqual(result.stack, result.steps[2].stack);
  assert.ok(result.display);
  assert.equal(result.printer?.available, true);
  assert.equal((await f.run()).status, 'rejected');
  assert.deepEqual(f.press(), [['two', 'enter'], ['enter'], ['add']]);
  assert.deepEqual(f.log.slice(-2), [cancel, unlock]);
});

test('A concurrent stop and partial receipt preserve the accepted prefix and release the lock without further reads or writes', async () => {
  const f = await fixture();
  f.transport.handle = async (...args) => {
    if (args[0] !== 'press_keys') return f.serve(...args);
    f.controller.abort();
    return { accepted: ['two'], rejected: [], cancelled: true };
  };
  const result = await f.run();
  assert.equal(result.status, 'interrupted');
  assert.equal(result.executed, 0);
  assert.equal(result.error.code, 'press_cancelled');
  assert.equal(result.error.inputSent, true);
  assert.equal(result.stack, null);
  assert.deepEqual(f.keys, ['two']);
  assert.deepEqual(f.log.slice(-3).map(c => c.name), ['press_keys', 'cancel', 'unlock_input']);
});
