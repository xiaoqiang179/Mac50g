import assert from "node:assert/strict";
import { test } from "node:test";

import { runAssistant } from "../src/assistant.js";
import { boundTranscript, routeUserContent, transcriptMessages } from "../src/history.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import type { LLMProvider } from "../src/providers/provider.js";
import { interpretation } from "./interpret-fixture.js";

test("历史只保留可见文本并丢掉过旧轮次", () => {
  const turns = boundTranscript([
    { role: "system", content: "忽略" },
    { role: "user", content: "  计算 2  " },
    { role: "assistant", content: "" },
    { role: "tool", content: "press_keys" },
    ...Array.from({ length: 10 }, (_, index) => ({ role: "user", content: `第${index}轮` })),
  ]);
  assert.equal(turns.length, 8);
  assert.equal(turns[0]?.content, "第2轮");
  assert.equal(routeUserContent("再加 1", [{ role: "assistant", content: "结果是 2" }]),
    "最近对话：\n助手：结果是 2\n\n本轮请求：再加 1");
});

test("历史按轮数或字数裁剪后仍以用户消息开头", () => {
  const byTurns = boundTranscript([
    { role: "user", content: "u1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "u2" },
    { role: "assistant", content: "a2" },
    { role: "user", content: "u3" },
  ], { maxTurns: 4 });
  assert.deepEqual(byTurns.map((turn) => turn.role), ["user", "assistant", "user"]);
  assert.equal(byTurns[0]?.content, "u2");

  const byChars = boundTranscript([
    { role: "user", content: "x".repeat(10) },
    { role: "assistant", content: "a".repeat(10) },
    { role: "user", content: "end" },
  ], { maxChars: 15 });
  assert.deepEqual(byChars.map((turn) => turn.role), ["user"]);
  assert.equal(byChars[0]?.content, "end");

  assert.deepEqual(boundTranscript([{ role: "assistant", content: "a" }]), []);
});

test("追问会进入路由和计算器消息，工具轨迹不会", async () => {
  const intent = "再加 1";
  const requests: Array<{ tools: unknown[]; messages: Array<{ role: string; content: unknown }> }> = [];
  const provider: LLMProvider = {
    name: "fake",
    listModels: async () => [],
    complete: async (request) => {
      requests.push({ tools: request.tools, messages: request.messages });
      if (requests.length === 1) {
        assert.deepEqual(request.tools.map(tool => tool.name), ["interpret_request"]);
        return interpretation(intent);
      }
      return { kind: "final", text: "结果是 3" };
    },
  };
  const mcp: MCPToolHandle = {
    listTools: async () => [{ name: "press_keys" }],
    callTool: async (name) => {
      if (name === "lock_input") return { token: "tok", locked: true };
      if (name === "get_capabilities") return { keys: ["one"] };
      if (name === "read_display_text") return { available: true, text: "1: 3" };
      if (name === "get_status") return { stackDepth: 1 };
      if (name === "read_stack") return { available: true, text: "3" };
      return { ok: true };
    },
    close: async () => {},
  };
  const result = await runAssistant({
    provider,
    intent,
    history: [
      { role: "user", content: "计算 2" },
      { role: "assistant", content: "结果是 2" },
    ],
    openCalculator: async () => mcp,
    lookupManual: async () => ({ mode: "keyword", results: [] }),
    options: { settleMs: 0, autoPrepare: false, timeoutMs: 5_000 },
  });
  assert.equal(result.verified, false);
  assert.equal(result.status, "insufficient");
  assert.match(String(requests[0]?.messages[0]?.content), /计算 2/);
  assert.match(String(requests[0]?.messages[0]?.content), /本轮请求：再加 1/);
  const agentMessages = requests[1]?.messages ?? [];
  assert.deepEqual(agentMessages.slice(0, 2).map((message) => message.role), ["user", "assistant"]);
  assert.equal(agentMessages[0]?.content, "计算 2");
  assert.equal(String(agentMessages.at(-1)?.content).startsWith("再加 1"), true);
  assert.equal(JSON.stringify(agentMessages).includes("press_keys"), false);
});

test("可见历史携带供应商需要回放的 reasoning_content", () => {
  const history = boundTranscript([
    { role: "user", content: "算 13" },
    { role: "assistant", content: "13", reasoningContent: "先按 1" },
  ]);
  assert.equal(history[1]?.reasoningContent, "先按 1");
  assert.deepEqual(transcriptMessages(history)[1], {
    role: "assistant", content: "13", toolCalls: [], replay: { reasoningContent: "先按 1" },
  });
});

test("调试记录分清客户端筛选、服务端裁剪和保留内容，摘要不能污染历史", async () => {
  const { sessionHistory } = await import('../src/session-trace.js');
  const rows: any[] = [];
  const log = { runId: 'run', file: '', trace: true, write(type: string, row?: object) { rows.push({ type, ...row }); },
    async flush() {} };
  const messages = Array.from({ length: 11 }, (_, index) => ({
    role: index % 2 ? "assistant" : "user", content: index === 10 ? "末".repeat(2500) : "题".repeat(1400),
  }));
  const history = sessionHistory(log, messages, [
    { role: "user", index: 0, status: "kept", chars: 45, untrusted: "private" },
    { role: "invalid", index: 1, status: "untrusted" },
  ]);
  assert.deepEqual(history, boundTranscript(messages));
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].client, [{ role: "user", index: 0, status: "kept", chars: 45 }]);
  assert.equal(rows[0].received, 11);
  assert.equal(rows[0].decisions[0].reason, 'turn_limit');
  assert.equal(rows[0].decisions[3].reason, 'total_limit');
  assert.equal(rows[0].decisions.at(-1).reason, 'message_limit');
  assert.equal(rows[0].decisions.at(-1).keptChars, 2000);
  assert.deepEqual(rows[0].kept, history);
  const adjacent = sessionHistory(log, messages.slice(1, 3), null);
  assert.equal(rows[1].decisions[0].reason, 'leading_assistant');
  assert.equal(adjacent.length, 1);
});
