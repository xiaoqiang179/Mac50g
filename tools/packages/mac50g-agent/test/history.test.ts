import assert from "node:assert/strict";
import { test } from "node:test";

import { runAssistant } from "../src/assistant.js";
import { boundTranscript, routeUserContent, transcriptMessages } from "../src/history.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import { toAnthropicMessages } from "../src/providers/claude.js";
import { toOpenAIMessages } from "../src/providers/openai.js";
import type { LLMProvider } from "../src/providers/provider.js";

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
  const requests: Array<{ tools: unknown[]; messages: Array<{ role: string; content: unknown }> }> = [];
  const provider: LLMProvider = {
    name: "fake",
    listModels: async () => [],
    complete: async (request) => {
      requests.push({ tools: request.tools, messages: request.messages });
      if (request.tools.length === 0 && requests.length === 1) {
        return { kind: "final", text: "calculator" };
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
    intent: "再加 1",
    history: [
      { role: "user", content: "计算 2" },
      { role: "assistant", content: "结果是 2" },
    ],
    openCalculator: async () => mcp,
    lookupManual: async () => ({ mode: "keyword", results: [] }),
    options: { settleMs: 0, autoPrepare: false, timeoutMs: 5_000 },
  });
  assert.equal(result.verified, true);
  assert.match(String(requests[0]?.messages[0]?.content), /计算 2/);
  assert.match(String(requests[0]?.messages[0]?.content), /本轮请求：再加 1/);
  const agentMessages = requests[1]?.messages ?? [];
  assert.deepEqual(agentMessages.slice(0, 2).map((message) => message.role), ["user", "assistant"]);
  assert.equal(agentMessages[0]?.content, "计算 2");
  assert.equal(String(agentMessages.at(-1)?.content).startsWith("再加 1"), true);
  assert.equal(JSON.stringify(agentMessages).includes("press_keys"), false);
});

test("思考块和 reasoning_content 在下一轮请求里回放", () => {
  const thinking = { type: "thinking", thinking: "先按 1", signature: "sig" };
  const tool = { type: "tool_use", id: "1", name: "press_keys", input: { keys: ["one"] } };
  const anthropic = toAnthropicMessages([
    { role: "user", content: "算" },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "1", name: "press_keys", arguments: { keys: ["one"] } }],
      replay: { anthropicContent: [thinking, tool] },
    },
  ]);
  assert.deepEqual(anthropic[1]?.content, [thinking, tool]);

  const openai = toOpenAIMessages([
    {
      role: "assistant",
      content: "先按 1",
      toolCalls: [{ id: "1", name: "press_keys", arguments: { keys: ["one"] } }],
      replay: { reasoningContent: "因为是加法" },
    },
  ]);
  assert.equal(openai[0]?.reasoning_content, "因为是加法");
  assert.equal(openai[0]?.content, "先按 1");

  const withoutToolCalls = toOpenAIMessages([
    { role: "user", content: "算" },
    {
      role: "assistant",
      content: "13",
      toolCalls: [],
      replay: { reasoningContent: "先按 1" },
    },
  ]);
  assert.equal(withoutToolCalls[1]?.reasoning_content, "先按 1");

  const history = boundTranscript([
    { role: "user", content: "算 13" },
    { role: "assistant", content: "13", reasoningContent: "先按 1" },
  ]);
  assert.equal(history[1]?.reasoningContent, "先按 1");
  assert.equal(
    toOpenAIMessages(transcriptMessages(history))[1]?.reasoning_content,
    "先按 1",
  );
});
