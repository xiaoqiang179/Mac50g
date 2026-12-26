import assert from "node:assert/strict";
import { test } from "node:test";

import { RunStopped } from "../src/abort.js";
import { runAssistant } from "../src/assistant.js";
import { CalculatorSession } from "../src/calculator-session.js";
import {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_TIMEOUT_MS,
  parseMaxIterations,
  parseTimeoutMs,
} from "../src/limits.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import type { LLMProvider, LLMResponse } from "../src/providers/provider.js";
import { countedFixture, operations } from "./sequence-host.js";

test("轮数和超时参数接受 unlimited", () => {
  assert.equal(DEFAULT_MAX_ITERATIONS, 64);
  assert.equal(DEFAULT_TIMEOUT_MS, 180_000);
  assert.equal(parseMaxIterations("unlimited"), Number.POSITIVE_INFINITY);
  assert.equal(parseTimeoutMs("0"), Number.POSITIVE_INFINITY);
  assert.throws(() => parseTimeoutMs("abc"), /positive integer/);
});

const submit: LLMResponse = {
  kind: "tool_calls", calls: [{ id: "submit", name: "execute_sequence", arguments: { steps: operations } }],
};

const proposer: LLMProvider = {
  name: "fake", listModels: async () => [], complete: async () => submit,
};

test("基线锁定失败不申请审批，也不能释放其他持有者的输入锁", async () => {
  const f = await countedFixture();
  f.transport.handle = async name => { throw Error(name); };
  const result = await runAssistant({
    intent: "计算 2+2", provider: proposer, openCalculator: async () => f.context.mcp,
    sequenceReview: { async confirm() { return assert.fail("锁定失败"); } },
  });
  assert.equal(result.status, "rejected");
  assert.deepEqual(f.log.map(c => c.name), ["lock_input"]);
});

for (const stage of ["model", "connect", "list", "lock", "snapshot"] as const) {
  test("墙钟超时中止序列等待并仅释放已取得的锁 " + stage, { timeout: 3_000 }, async () => {
    const f = await countedFixture();
    const pending = new Promise<never>(() => {});
    const stops: string[] = [];
    const waiting: string[] = [];
    const hang = (part: string) => { waiting.push(part); return pending; };
    f.transport.handle = async (name, args, signal) => {
      if (stage === "lock" && name === "lock_input") return hang("lock");
      if (stage === "snapshot" && name === "read_stack_snapshot") return hang("snapshot");
      return f.serve(name, args, signal);
    };
    await assert.rejects(runAssistant({
      intent: "计算 2+2", options: { timeoutMs: 80 },
      sequenceReview: { async confirm() { return assert.fail("没有稳定的读回"); } },
      provider: { ...proposer, async complete() { return stage === "model" ? hang("model") : submit; } },
      openCalculator: async () => stage === "connect" ? hang("connect") : {
        ...f.context.mcp, listTools: stage === "list" ? () => hang("list") : f.context.mcp.listTools,
      },
      onEvent(event) { if (event.type === "cancelled") stops.push(event.code); },
    }), { reason: "timeout", keys: [] });
    assert.deepEqual(waiting, [stage]);
    assert.deepEqual(stops, ["timeout"]);
    const cleanup = f.log.filter(c => ["cancel", "unlock_input"].includes(c.name));
    // 列出工具先于取锁，只有读现场时卡住才应持有令牌。
    assert.deepEqual(cleanup.map(c => c.name), stage === "snapshot" ? ["cancel", "unlock_input"] : []);
    assert.ok(cleanup.every(c => c.args.token === "local-only"));
    assert.deepEqual(f.press(), []);
  });
}

test("lock_input 超时后才返回 token 时会立刻补解锁", async () => {
  const calls: string[] = [];
  let releaseLock: ((value: { token: string }) => void) | undefined;
  const pendingLock = new Promise<{ token: string }>((resolve) => {
    releaseLock = resolve;
  });
  const mcp: MCPToolHandle = {
    listTools: async () => [],
    callTool: async (name) => {
      calls.push(name);
      if (name === "lock_input") return pendingLock;
      return {};
    },
    close: async () => {},
  };
  const session = new CalculatorSession(mcp);
  const abort = new AbortController();
  const locking = session.lock(60_000, abort.signal);
  abort.abort();
  await assert.rejects(locking);
  assert.equal(session.acquired, false);
  releaseLock?.({ token: "tok" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["lock_input", "unlock_input"]);
});

test("会话结束时 cancel 带上当前锁 token", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const mcp: MCPToolHandle = {
    listTools: async () => [],
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === "lock_input") return { token: "tok", locked: true };
      return {};
    },
    close: async () => {},
  };
  const session = new CalculatorSession(mcp);
  await session.lock(60_000);
  await session.close();
  assert.deepEqual(calls.map((call) => call.name), ["lock_input", "cancel", "unlock_input"]);
  assert.deepEqual(calls[1]?.args, { token: "tok" });
  assert.deepEqual(calls[2]?.args, { token: "tok" });
});

test("默认轮数和超量配置受同一上限约束，耗尽时保留已执行前缀", async () => {
  for (const maxIterations of [undefined, Infinity, 1]) {
    const f = await countedFixture();
    const limits: unknown[] = [];
    let calls = 0;
    const result = await runAssistant({
      intent: "计算 2+2", options: { maxIterations },
      log: { trace: true, file: "", runId: "test", async flush() {}, write(type, row) {
        if (type === "agent_decision" && row?.stage === "task_context") limits.push(row.maxIterations);
      } },
      provider: { ...proposer, async complete() {
        calls++;
        if (maxIterations === 1) return submit;
        return { kind: "tool_calls", calls: [{ id: "ask", name: "ask_user", arguments: { question: "保留哪些值？" } }] };
      } },
      openCalculator: async () => f.context.mcp, sequenceReview: { async confirm() { return true; } },
    });
    assert.deepEqual(limits, [maxIterations === 1 ? 1 : DEFAULT_MAX_ITERATIONS]);
    assert.equal(calls, 1);
    assert.equal(result.status, maxIterations === 1 ? "partial" : "awaiting_confirmation");
    assert.deepEqual(result.keys, maxIterations === 1 ? ["two", "enter", "enter", "add"] : []);
  }
});

test("按键后的模型请求超时，异常和停止事件都保留宿主确认的按键", async () => {
  const f = await countedFixture();
  const controller = new AbortController();
  const stops: string[][] = [];
  const expected = ["two", "enter", "enter", "add"];
  await assert.rejects(runAssistant({
    intent: "输入 2 再加自身", signal: controller.signal, options: { timeoutMs: Infinity },
    sequenceReview: { async confirm() { return true; } },
    openCalculator: async () => f.context.mcp,
    onEvent(event) { if (event.type === "cancelled") stops.push(event.keys); },
    provider: {
      ...proposer,
      async complete({ tools, signal }) {
        if (!f.count()) return submit;
        assert.deepEqual(tools.map(tool => tool.name), ["finish_task"]);
        controller.abort(new RunStopped("模拟超时", "timeout"));
        throw signal?.reason;
      },
    },
  }), { reason: "timeout", keys: expected });
  assert.deepEqual(stops, [expected]);
  assert.equal(f.count(), operations.length);
});
