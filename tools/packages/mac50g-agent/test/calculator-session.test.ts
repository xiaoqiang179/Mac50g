import assert from "node:assert/strict";
import { test } from "node:test";

import { setImmediate as nextTurn, setTimeout as delay } from "node:timers/promises";
import { CalculatorSession } from "../src/calculator-session.js";
import type { MCPToolHandle } from "../src/mcp-client.js";

function fixture() {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const results: Record<string, unknown> = { lock_input: { token: "owner" } };
  const session = new CalculatorSession({
    async listTools() { return []; },
    async callTool(name, args) {
      calls.push([name, args]);
      return results[name];
    },
    async close() { assert.fail("会话不负责关闭底层连接"); },
  });
  return { session, calls, results };
}

test("会话只给写入、取消和原子快照附加自己的令牌，保留部分接收结果", async () => {
  const { session, calls, results } = fixture();
  assert.throws(() => session.tools, /尚未锁定/);
  await session.lock(3000);
  const tools = session.tools;
  const press = Object.freeze({ keys: ["one", "two"] });
  results.press_keys = { accepted: ["one"], cancelled: true };
  assert.equal(await tools.callTool("press_keys", press), results.press_keys);
  await tools.callTool("read_stack", { level: 1 });
  await tools.callTool("read_stack_snapshot", Object.freeze({ token: "other" }));
  await tools.callTool("hold_key", { key: "leftShift", down: true });
  results.cancel = { ok: false, cancelled: false };
  await assert.rejects(tools.callTool("cancel", { token: "other" }), /已过期/);
  assert.deepEqual(calls, [
    ["lock_input", { ttlMs: 3000 }],
    ["press_keys", { ...press, token: "owner" }],
    ["read_stack", { level: 1 }],
    ["read_stack_snapshot", { token: "owner" }],
    ["hold_key", { key: "leftShift", down: true, token: "owner" }],
    ["cancel", { token: "owner" }],
  ]);
});

test("旧句柄无法重新落锁、写入或关闭下一次会话", async () => {
  const { session, calls, results } = fixture();
  await session.lock(3000);
  const old = session.tools;
  await assert.rejects(old.callTool("lock_input", {}), /不能/);
  await assert.rejects(old.callTool("unlock_input", {}), /不能/);
  await old.close();
  results.lock_input = { token: "new" };
  await session.lock(4000);
  await assert.rejects(old.callTool("press_keys", { keys: ["two"] }), /已结束/);
  await old.close();
  await session.tools.callTool("cancel", {});
  assert.deepEqual(calls, [
    ["lock_input", { ttlMs: 3000 }], ["cancel", { token: "owner" }],
    ["unlock_input", { token: "owner" }], ["lock_input", { ttlMs: 4000 }],
    ["cancel", { token: "new" }],
  ]);
});

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function sessionWith(callTool: MCPToolHandle["callTool"]) {
  return new CalculatorSession({ callTool, listTools: async () => [], close: async () => assert.fail() });
}

test("64 个竞争者只有一个能开始落锁，重复收尾共用一次取消和解锁", async () => {
  const lock = pending<{ token: string }>();
  const cleanup = pending<{ ok: boolean }>();
  const calls: string[] = [];
  const session = sessionWith(async name => {
    calls.push(name);
    if (name === "lock_input") return lock.promise;
    if (name === "cancel") return cleanup.promise;
    return { ok: true, locked: false };
  });
  const first = session.lock(30000);
  await Promise.all(Array.from({ length: 63 }, () => assert.rejects(session.lock(30000), /使用输入锁/)));
  assert.deepEqual(calls, ["lock_input"]);
  assert.equal(session.acquired, false);
  lock.resolve({ token: "owner" });
  await first;
  assert.equal(session.acquired, true);
  await assert.rejects(session.lock(30000), /使用输入锁/);
  const releases = Array.from({ length: 64 }, () => session.release());
  assert.equal(session.acquired, false);
  await assert.rejects(session.lock(30000), /使用输入锁/);
  assert.deepEqual(calls, ["lock_input", "cancel"]);
  cleanup.resolve({ ok: true });
  for (const reply of await Promise.all(releases)) assert.deepEqual(reply, { cancelled: true, unlocked: true });
  assert.equal(await session.release(), undefined);
  assert.deepEqual(calls, ["lock_input", "cancel", "unlock_input"]);
});

test("连续取消 32 次加锁，乱序迟到响应只撤销各自的旧令牌", async () => {
  const requests = Array.from({ length: 32 }, () => pending<{ token: string }>());
  let i = 0;
  const released: unknown[] = [];
  const session = sessionWith(async (name, args) => {
    if (name === "lock_input") return requests[i++]?.promise ?? { token: "current" };
    if (name === "unlock_input") released.push(args.token);
    if (name === "read_stack_snapshot") assert.equal(args.token, "current");
    assert.notEqual(name, "cancel");
    return { ok: true, locked: false };
  });
  for (let id = 0; id < requests.length; id++) {
    const control = new AbortController();
    const rejected = assert.rejects(session.lock(30000, control.signal), { name: "AbortError" });
    if (id % 2) control.abort();
    else await session.close();
    await rejected;
    assert.equal(session.acquired, false);
  }
  await session.lock(30000);
  const expected = requests.map((_, index) => "stale-" + index).reverse();
  for (const [index, token] of expected.entries()) requests[31 - index].resolve({ token });
  await nextTurn();
  assert.deepEqual(released, expected);
  assert.equal(session.acquired, true);
  await session.tools.callTool("read_stack_snapshot", {});
});

test("同一轮取消与加锁回包竞争时不留下迟到租约，也不释放复用令牌的新持有者", async () => {
  const delayed = pending<{ token: string }>();
  const cancel = new AbortController();
  let attempt = 0;
  const calls: string[] = [];
  const session = sessionWith(async name => {
    calls.push(name);
    if (name === "lock_input") return attempt++ ? { token: "reused" } : delayed.promise;
    return { ok: true, locked: false };
  });
  const locking = session.lock(30000, cancel.signal);
  cancel.abort();
  await assert.rejects(locking);
  await session.lock(30000);
  delayed.resolve({ token: "reused" });
  await nextTurn();
  const old = session.tools;
  await session.close();
  await session.lock(30000);
  await old.close();
  await assert.rejects(old.listTools(), /已结束/);
  await assert.rejects(old.callTool("press_keys", { keys: ["one"] }), /已结束/);
  assert.equal(session.acquired, true);
  assert.deepEqual(calls, ["lock_input", "lock_input", "cancel", "unlock_input", "lock_input"]);
  await session.close();
});

test("取消时不等待失联的写入，允许先释放按键，最终清理使用独立信号", { timeout: 2000 }, async () => {
  const control = new AbortController();
  const blocked = pending<unknown>();
  const calls: string[] = [];
  const session = sessionWith(async (name, args, signal) => {
    calls.push(name);
    if (name === "lock_input") return { token: "owner" };
    assert.equal(args.token, "owner");
    assert.equal(signal?.aborted, false);
    if (name === "press_keys") return blocked.promise;
    return { ok: true, locked: false };
  });
  await session.lock(30000, control.signal);
  const tools = session.tools;
  const sent = tools.callTool("press_keys", { keys: ["one", "two"] });
  control.abort();
  await assert.rejects(sent, { name: "AbortError" });
  await assert.rejects(tools.callTool("hold_key", { key: "one", down: true }), { name: "AbortError" });
  await tools.callTool("cancel", {});
  assert.deepEqual(await session.release(), { cancelled: true, unlocked: true });
  blocked.resolve({ accepted: ["one"], cancelled: true });
  await nextTurn();
  assert.deepEqual(calls, ["lock_input", "press_keys", "cancel", "cancel", "unlock_input"]);
});

test("主动关闭使在途快照失效，不把迟到读回交给下一任持有者", { timeout: 2000 }, async () => {
  const delayed = pending<unknown>();
  let locks = 0;
  const session = sessionWith(async (name, args) => {
    if (name === "lock_input") return { token: "owner-" + ++locks };
    if (name === "read_stack_snapshot") return args.token === "owner-1" ? delayed.promise : "new";
    return { ok: true, locked: false };
  });
  await session.lock(30000);
  const read = assert.rejects(session.tools.callTool("read_stack_snapshot", {}), { name: "AbortError" });
  await session.close();
  await read;
  await session.lock(30000);
  delayed.resolve("old");
  assert.equal(await session.tools.callTool("read_stack_snapshot", {}), "new");
  await session.close();
});

test("清理动作分别限时，取消失败也必须尝试解锁，异常和错误回执均不算成功", { timeout: 2000 }, async () => {
  for (const hanging of ["cancel", "unlock_input", "both", "error", "refused"]) {
    const calls: string[] = [];
    const session = sessionWith(async (name, args) => {
      calls.push(name);
      if (name === "lock_input") return { token: "owner" };
      assert.equal(args.token, "owner");
      if (name === hanging || hanging === "both") return new Promise(() => {});
      if (hanging === "error") throw new Error("连接已关闭");
      if (hanging === "refused") return { ok: false, locked: true };
      return { ok: true, locked: false };
    });
    await session.lock(30000);
    assert.deepEqual(await session.release(10), {
      cancelled: hanging === "unlock_input", unlocked: hanging === "cancel",
    });
    assert.equal(session.acquired, false);
    assert.deepEqual(calls, ["lock_input", "cancel", "unlock_input"]);
  }
});

test("本机期限、宿主提前失锁和令牌被拒绝后，旧句柄均不再向设备发键", async () => {
  for (const event of ["expired", "get_status", "cancel"]) {
    const { session, calls, results } = fixture();
    results.lock_input = { token: "owner", ttlMs: event === "expired" ? 20 : 30000 };
    await session.lock(30000);
    const handle = session.tools;
    if (event === "expired") await delay(30);
    if (event === "get_status") {
      results.get_status = { inputLocked: false };
      assert.deepEqual(await handle.callTool("get_status", {}), results.get_status);
    }
    if (event === "cancel") {
      results.cancel = { ok: false };
      await assert.rejects(handle.callTool("cancel", {}), /已过期/);
    }
    assert.equal(session.acquired, false);
    await assert.rejects(handle.callTool("press_keys", { keys: ["one"] }), /已过期/);
    assert.equal(calls.some(([name]) => name === "press_keys"), false);
    await session.close();
  }
});

test("拒绝非法租期和失真的加锁回执，不对未获准令牌发送清理请求", async () => {
  const { session, calls, results } = fixture();
  for (const ttl of [-1, Infinity, NaN, 0.5, 3_600_001]) await assert.rejects(session.lock(ttl));
  assert.equal(calls.length, 0);
  for (const lock of [{}, { token: " " }, { token: "borrowed", locked: false }, { token: "borrowed", ok: false }]) {
    results.lock_input = lock;
    await assert.rejects(session.lock(1000), /token/);
    assert.equal(session.acquired, false);
    await session.close();
  }
  assert.deepEqual(calls.map(([name]) => name), Array(4).fill("lock_input"));
});

test("取消和部分回执同时到达时只保留宿主确认中止的按键，不放行后续输入", async () => {
  for (const cancelled of [true, false]) {
    const control = new AbortController();
    const reply = { accepted: ["one"], cancelled };
    let sent = 0;
    const session = sessionWith(async name => {
      if (name === "lock_input") return { token: "owner" };
      if (name === "press_keys") {
        sent++;
        control.abort();
        // 模拟工具链在交还同一次回执前异步登记观测数据。
        await Promise.resolve();
        await Promise.resolve();
        return reply;
      }
      return { ok: true, locked: false };
    });
    await session.lock(30000, control.signal);
    const request = session.tools.callTool("press_keys", { keys: ["one", "two"] });
    if (cancelled) assert.equal(await request, reply);
    else await assert.rejects(request, { name: "AbortError" });
    await assert.rejects(session.tools.callTool("press_keys", { keys: ["three"] }), { name: "AbortError" });
    assert.equal(sent, 1);
    await session.close();
  }
});
