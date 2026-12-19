import assert from "node:assert/strict";
import { test } from "node:test";

import { CalculatorSession } from "../src/calculator-session.js";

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

test("会话仅给写入和取消附加令牌，不修改模型参数与宿主部分接收结果", async () => {
  const { session, calls, results } = fixture();
  assert.throws(() => session.tools, /尚未锁定/);
  await session.lock(3000);
  const tools = session.tools;
  const press = Object.freeze({ keys: ["one", "two"] });
  results.press_keys = { accepted: ["one"], cancelled: true };
  assert.equal(await tools.callTool("press_keys", press), results.press_keys);
  await tools.callTool("read_stack", { level: 1 });
  await tools.callTool("hold_key", { key: "leftShift", down: true });
  results.cancel = { ok: false, cancelled: false };
  await assert.rejects(tools.callTool("cancel", { token: "other" }), /已过期/);
  assert.deepEqual(calls, [
    ["lock_input", { ttlMs: 3000 }],
    ["press_keys", { ...press, token: "owner" }],
    ["read_stack", { level: 1 }],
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
