import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { test } from "node:test";

import { runAssistant } from "../src/assistant.js";
import type { AgentEvent } from "../src/events.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import type { LLMProvider, LLMResponse } from "../src/providers/provider.js";

// 从真实运行日志导出的回放场景；源日志名记录在每个场景的 sourceLog 字段。
const fixturesDirectory = fileURLToPath(new URL("../../test/fixtures/replay/", import.meta.url));

interface ReplayFixture {
  name: string;
  sourceLog: string;
  intent: string;
  routeText: string;
  responses: LLMResponse[];
  finalDisplayText: string;
  finalStack?: { objectType?: string; text?: string };
  expected: {
    answer: string;
    keys: string[];
    verified: boolean;
    toolCallCount: number;
  };
}

function scriptedProvider(responses: LLMResponse[]) {
  const requests: Parameters<LLMProvider["complete"]>[0][] = [];
  const remaining = [...responses];
  const model: LLMProvider = {
    name: "replay",
    model: "replay-model",
    listModels: async () => [],
    complete: async (request) => {
      requests.push(request);
      const response = remaining.shift();
      assert.ok(response, "回放的模型响应提前耗尽");
      return response;
    },
  };
  return { model, requests, remaining };
}

function replayMCP(
  fixture: ReplayFixture,
  calls: Array<{ name: string; args: Record<string, unknown> }>,
): MCPToolHandle {
  return {
    listTools: async () => ["get_capabilities", "get_status", "read_display", "read_display_text",
      "read_stack", "press_keys", "hold_key"].map(name => ({ name })),
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === "get_capabilities") return { model: "HP50g", keys: [] };
      if (name === "get_status") return { stackDepth: 0, shutdown: false, cpuIdle: true, keyboardPending: false };
      if (name === "read_display_text") {
        return { available: true, text: fixture.finalDisplayText };
      }
      if (name === "read_stack") {
        return { available: true, level: 1, depth: 1, ...fixture.finalStack };
      }
      if (name === "lock_input") return { ok: true, locked: true, token: "replay" };
      if (name === "unlock_input") return { ok: true, locked: false };
      return { ok: true };
    },
    close: async () => {},
  };
}

test("JSONL 日志回放：路由、自动预处理、工具循环与最终证据保持一致", async () => {
  const files = (await readdir(fixturesDirectory)).filter((file) => file.endsWith(".json")).sort();
  assert.ok(files.length > 0, "缺少回放场景");
  for (const file of files) {
    const fixture = JSON.parse(
      await readFile(join(fixturesDirectory, file), "utf8"),
    ) as ReplayFixture;
    const provider = scriptedProvider([
      { kind: "final", text: fixture.routeText },
      ...fixture.responses,
    ]);
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const events: AgentEvent[] = [];
    const result = await runAssistant({
      provider: provider.model,
      intent: fixture.intent,
      openCalculator: async () => replayMCP(fixture, calls),
      lookupManual: async () => ({ mode: "keyword", results: [] }),
      options: {
        settleMs: 0, vision: true,
        // 不传 maxIterations：默认 64 轮必须足以跑完 57 轮真实回放。
        timeoutMs: Number.POSITIVE_INFINITY,
        verificationRetries: 0,
      },
      onEvent: (event) => events.push(event),
    });

    assert.equal(provider.remaining.length, 0, `${fixture.name} 有未消费的模型响应`);
    assert.equal(result.answer, fixture.expected.answer);
    assert.deepEqual(result.keys, fixture.expected.keys);
    assert.equal(result.verified, fixture.expected.verified);
    assert.equal(result.toolCallCount, fixture.expected.toolCallCount);
    assert.equal(result.displayText, fixture.finalDisplayText);
    assert.deepEqual(JSON.parse(JSON.stringify(result.stack ?? null)), fixture.finalStack ?? null);
    // 任务开始前已确定性执行状态规范化，并把结果注入第一次模型请求。
    assert.ok(calls.some((call) => call.name === "cancel"));
    assert.ok(events.some((event) => event.type === "tool_start" && event.name === "prepare_calculator"));
    assert.ok(events.some((event) => event.type === "tool_result" && event.name === "prepare_calculator"));
    const firstAgentRequest = provider.requests[1];
    assert.ok(firstAgentRequest);
    assert.match(String(firstAgentRequest.messages[0].content), /任务开始前的计算器状态/);
  }
});
