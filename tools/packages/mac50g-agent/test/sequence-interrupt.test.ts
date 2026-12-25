import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fixture, operations } from './sequence-host.js';

const cancel = { name: 'cancel', args: { token: 'local-only', stopInput: true } };
const unlock = { name: 'unlock_input', args: { token: 'local-only' } };

test('任务已经取消时不请求输入锁', async () => {
  const f = await fixture();
  f.controller.abort();
  const result = await f.run();
  assert.equal(result.status, 'rejected');
  assert.equal(result.error.code, 'cancelled');
  assert.deepEqual(f.log, []);
});

test('落锁后连接中断，未收到令牌时不能盲目解锁或重放', async () => {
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

// 宿主已经处理请求，却不响应 signal。迟到回执只能用于归还锁，不能恢复执行或补记按键。
const phases = [
  { label: '落锁', tool: 'lock_input', writes: 0 },
  { label: '起始快照', tool: 'read_stack_snapshot', writes: 0 },
  { label: '第二步按键', tool: 'press_keys', writes: 2 },
  { label: '第二步写后快照', tool: 'read_stack_snapshot', writes: 2 },
];

for (const reason of ['cancelled', 'timeout']) {
  test(`宿主阻塞时${reason === 'cancelled' ? '用户取消' : '任务超时'}只执行清理`, { concurrency: true }, async t => {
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

      // 读回单次预算长于整轮，避免误测成局部读回失败。
      const result = await f.run(operations, { timeoutMs: 1500, readTimeoutMs: 3000 });
      assert.ok(cut, '必须到达指定阻塞点');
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

test('按键入队后取消，清理失败仍要尝试解锁并保留最初的中止原因', async () => {
  const f = await fixture();
  f.transport.handle = async (...args) => {
    const reply = await f.serve(...args);
    // 等回执先通过 Promise 链交给执行器，在键盘排空等待期间中止。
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

test('末步已读回但交还锁无回执，保留完整现场并阻止同一授权重放', { timeout: 5000 }, async () => {
  const f = await fixture();
  let competing = '';
  f.transport.handle = async (...args) => {
    const reply = await f.serve(...args);
    if (args[0] !== 'unlock_input') return reply;
    // 解锁等待期仍应独占设备，另一份授权不能抢在收尾之前重新下发。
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

test('用户停止与部分接收回执同时到达，报告真实前缀后即释放，不能追加读写', async () => {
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
