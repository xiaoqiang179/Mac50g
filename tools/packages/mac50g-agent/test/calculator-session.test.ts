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
    async close() { assert.fail("The session must leave the underlying connection open"); },
  });
  return { session, calls, results };
}

test("Only writes, cancellation, and atomic snapshots use the session token, and partial acceptance is preserved", async () => {
  const { session, calls, results } = fixture();
  assert.throws(() => session.tools, /does not hold the input lock/);
  await session.lock(3000);
  const tools = session.tools;
  const press = Object.freeze({ keys: ["one", "two"] });
  results.press_keys = { accepted: ["one"], cancelled: true };
  assert.equal(await tools.callTool("press_keys", press), results.press_keys);
  await tools.callTool("read_stack", { level: 1 });
  await tools.callTool("read_stack_snapshot", Object.freeze({ token: "other" }));
  await tools.callTool("hold_key", { key: "leftShift", down: true });
  results.cancel = { ok: false, cancelled: false };
  await assert.rejects(tools.callTool("cancel", { token: "other" }), /session has expired/);
  assert.deepEqual(calls, [
    ["lock_input", { ttlMs: 3000 }],
    ["press_keys", { ...press, token: "owner" }],
    ["read_stack", { level: 1 }],
    ["read_stack_snapshot", { token: "owner" }],
    ["hold_key", { key: "leftShift", down: true, token: "owner" }],
    ["cancel", { token: "owner" }],
  ]);
});

test("Stale handles cannot lock again, write, or close the next session", async () => {
  const { session, calls, results } = fixture();
  await session.lock(3000);
  const old = session.tools;
  await assert.rejects(old.callTool("lock_input", {}), /cannot manage the input lock/);
  await assert.rejects(old.callTool("unlock_input", {}), /cannot manage the input lock/);
  await old.close();
  results.lock_input = { token: "new" };
  await session.lock(4000);
  await assert.rejects(old.callTool("press_keys", { keys: ["two"] }), /session has ended/);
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

test("Only one of 64 contenders can acquire the lock, and repeated cleanup shares one cancel and one unlock", async () => {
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
  await Promise.all(Array.from({ length: 63 }, () => assert.rejects(session.lock(30000), /already using the input lock/)));
  assert.deepEqual(calls, ["lock_input"]);
  assert.equal(session.acquired, false);
  lock.resolve({ token: "owner" });
  await first;
  assert.equal(session.acquired, true);
  await assert.rejects(session.lock(30000), /already using the input lock/);
  const releases = Array.from({ length: 64 }, () => session.release());
  assert.equal(session.acquired, false);
  await assert.rejects(session.lock(30000), /already using the input lock/);
  assert.deepEqual(calls, ["lock_input", "cancel"]);
  cleanup.resolve({ ok: true });
  for (const reply of await Promise.all(releases)) assert.deepEqual(reply, { cancelled: true, unlocked: true });
  assert.equal(await session.release(), undefined);
  assert.deepEqual(calls, ["lock_input", "cancel", "unlock_input"]);
});

test("Out-of-order replies to 32 cancelled lock requests release only their own old tokens", async () => {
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

test("Cancellation racing a lock reply leaves no late lease and preserves a new owner with a reused token", async () => {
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
  await assert.rejects(old.listTools(), /session has ended/);
  await assert.rejects(old.callTool("press_keys", { keys: ["one"] }), /session has ended/);
  assert.equal(session.acquired, true);
  assert.deepEqual(calls, ["lock_input", "lock_input", "cancel", "unlock_input", "lock_input"]);
  await session.close();
});

test("Cancellation can release keys without waiting for a lost write and cleanup uses its own signal", { timeout: 2000 }, async () => {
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

test("Closing invalidates in-flight snapshots and keeps late readbacks away from the next owner", { timeout: 2000 }, async () => {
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

test("Separate cleanup deadlines allow unlock after cancellation fails and reject errors and negative receipts", { timeout: 2000 }, async () => {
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

test("A local deadline, early host lock loss, or token rejection blocks further keys from the old handle", async () => {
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
      await assert.rejects(handle.callTool("cancel", {}), /session has expired/);
    }
    assert.equal(session.acquired, false);
    await assert.rejects(handle.callTool("press_keys", { keys: ["one"] }), /session has expired/);
    assert.equal(calls.some(([name]) => name === "press_keys"), false);
    await session.close();
  }
});

test("Reject invalid leases and malformed lock receipts without cleaning up ungranted tokens", async () => {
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

test("Cancellation racing a partial receipt retains only acknowledged cancelled keys and blocks further input", async () => {
  for (const cancelled of [true, false]) {
    const control = new AbortController();
    const reply = { accepted: ["one"], cancelled };
    let sent = 0;
    const session = sessionWith(async name => {
      if (name === "lock_input") return { token: "owner" };
      if (name === "press_keys") {
        sent++;
        control.abort();
        // Simulate the tool layer recording observations asynchronously before returning the same receipt.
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
