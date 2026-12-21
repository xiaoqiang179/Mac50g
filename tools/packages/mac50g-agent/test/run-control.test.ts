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
import { interpretation } from "./interpret-fixture.js";

test("轮数和超时参数接受 unlimited", () => {
  assert.equal(DEFAULT_MAX_ITERATIONS, 64);
  assert.equal(DEFAULT_TIMEOUT_MS, 180_000);
  assert.equal(parseMaxIterations("unlimited"), Number.POSITIVE_INFINITY);
  assert.equal(parseTimeoutMs("0"), Number.POSITIVE_INFINITY);
  assert.throws(() => parseTimeoutMs("abc"), /正整数/);
});

test("锁定失败不会 cancel 或 unlock", async () => {
  const intent = "计算 1+1";
  const calls: string[] = [];
  const provider: LLMProvider = {
    name: "fake",
    listModels: async () => [],
    complete: async () => interpretation(intent),
  };
  await assert.rejects(
    runAssistant({
      provider,
      intent,
      openCalculator: async () => ({
        listTools: async () => [],
        callTool: async (name) => {
          calls.push(name);
          if (name === "lock_input") throw new Error("user input already locked");
          return {};
        },
        close: async () => {},
      }),
      lookupManual: async () => ({ mode: "keyword", results: [] }),
      options: { timeoutMs: 5_000, settleMs: 0 },
    }),
    /already locked/,
  );
  assert.deepEqual(calls, ["lock_input"]);
});

test("墙钟超时会中止卡住的手册路由", async () => {
  const provider: LLMProvider = {
    name: "hanging",
    listModels: async () => [],
    complete: (params) => new Promise<LLMResponse>((_resolve, reject) => {
      const fail = () => reject(Object.assign(new Error("已取消"), { name: "AbortError" }));
      if (params.signal?.aborted) {
        fail();
        return;
      }
      params.signal?.addEventListener("abort", fail, { once: true });
    }),
  };
  await assert.rejects(
    runAssistant({
      provider,
      intent: "如何更换电池",
      openCalculator: async () => {
        throw new Error("手册路径不应打开计算器");
      },
      lookupManual: async () => ({ mode: "keyword", results: [] }),
      options: { timeoutMs: 30, settleMs: 0 },
    }),
    /超过墙钟超时/,
  );
});

test("openCalculator 卡住时也会被墙钟超时中止", { timeout: 2_000 }, async () => {
  const intent = "计算 1+1";
  const provider: LLMProvider = {
    name: "hanging-connect",
    listModels: async () => [],
    complete: async () => interpretation(intent),
  };
  await assert.rejects(
    runAssistant({
      provider,
      intent,
      openCalculator: () => new Promise<MCPToolHandle>(() => {}),
      lookupManual: async () => ({ mode: "keyword", results: [] }),
      options: { timeoutMs: 30, settleMs: 0 },
    }),
    /超过墙钟超时/,
  );
});

test("listTools 卡住时超时仍解锁并结束任务", { timeout: 2_000 }, async () => {
  const intent = "计算 1+1";
  let unlocked = false;
  const mcp: MCPToolHandle = {
    listTools: () => new Promise(() => {}),
    callTool: async (name) => {
      if (name === "lock_input") return { token: "tok", locked: true };
      if (name === "unlock_input") {
        unlocked = true;
        return { locked: false };
      }
      return {};
    },
    close: async () => {},
  };
  const provider: LLMProvider = {
    name: "hanging-tools",
    listModels: async () => [],
    complete: async () => interpretation(intent),
  };
  await assert.rejects(
    runAssistant({
      provider,
      intent,
      openCalculator: async () => mcp,
      lookupManual: async () => ({ mode: "keyword", results: [] }),
      options: { timeoutMs: 30, settleMs: 0 },
    }),
    /超过墙钟超时/,
  );
  assert.equal(unlocked, true);
});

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

test("未指定轮数时计算器循环在默认上限停止并带上已执行按键", async () => {
  const intent = "一直按 1";
  const mcp: MCPToolHandle = {
    listTools: async () => [{ name: "press_keys" }],
    callTool: async (name, args) => {
      if (name === "press_keys") return { accepted: args.keys };
      if (name === "lock_input") return { token: "tok", locked: true };
      if (name === "get_capabilities") return { keys: ["one"] };
      if (name === "read_display_text") return { available: true, text: "1" };
      if (name === "get_status") return { stackDepth: 0 };
      if (name === "read_stack") return { available: true, text: "1" };
      return { ok: true };
    },
    close: async () => {},
  };
  const provider: LLMProvider = {
    name: "loop",
    listModels: async () => [],
    complete: async (request) => {
      if (request.tools[0]?.name === "interpret_request") return interpretation(intent);
      return {
        kind: "tool_calls",
        calls: [{ id: "c", name: "press_keys", arguments: { keys: ["one"] } }],
      };
    },
  };
  await assert.rejects(
    runAssistant({
      provider,
      intent,
      openCalculator: async () => mcp,
      lookupManual: async () => ({ mode: "keyword", results: [] }),
      options: { settleMs: 0, timeoutMs: Number.POSITIVE_INFINITY },
    }),
    /超过最大迭代次数（64）。已执行按键：(?:one ?){64}/,
  );
});

test("按键后的模型请求超时，异常和停止事件都保留宿主确认的按键", async () => {
  const controller = new AbortController();
  const stops: string[][] = [];
  const intent = "输入 12";
  let pressed = false;
  const mcp: MCPToolHandle = {
    listTools: async () => [{ name: "press_keys" }],
    async callTool(name) {
      if (name === "lock_input") return { token: "t" };
      if (name === "press_keys") {
        pressed = true;
        return { accepted: ["one"], cancelled: true };
      }
      return {};
    },
    close: async () => {},
  };
  await assert.rejects(runAssistant({
    intent, signal: controller.signal, options: { timeoutMs: Infinity, settleMs: 0 },
    openCalculator: async () => mcp, lookupManual: async () => ({ mode: "keyword", results: [] }),
    onEvent(event) { if (event.type === "cancelled") stops.push(event.keys); },
    provider: {
      name: "timeout", listModels: async () => [],
      async complete({ tools, signal }) {
        if (tools[0]?.name === "interpret_request") return interpretation(intent);
        if (!pressed) return { kind: "tool_calls", calls: [
          { id: "p", name: "press_keys", arguments: { keys: ["one", "two"] } },
        ] };
        controller.abort(new RunStopped("模拟超时", "timeout"));
        throw signal?.reason;
      },
    },
  }), (error: unknown) => {
    assert.ok(error instanceof RunStopped);
    assert.equal(error.reason, "timeout");
    assert.deepEqual(error.keys, ["one"]);
    return true;
  });
  assert.deepEqual(stops, [["one"]]);
});
