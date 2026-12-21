import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { test } from "node:test";

import { runAssistant } from "../src/assistant.js";
import type { AgentEvent } from "../src/events.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import type { LLMProvider, LLMResponse } from "../src/providers/provider.js";
import { interpretation } from "./interpret-fixture.js";

// 从真实运行日志导出的回放场景；源日志名记录在每个场景的 sourceLog 字段。
const fixturesDirectory = fileURLToPath(new URL("../../test/fixtures/replay/", import.meta.url));

interface ReplayFixture {
  name: string;
  sourceLog: string;
  intent: string;
  routeText: "manual" | "calculator";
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
  // 日志只保留了最终快照。这里按实际提交的键序模拟极限录入后的中间栈，供执行前检查。
  // 这些输入不是历史 ROM 的独立读回证据。故意保留原始终态中无法解码的分式。
  const taps: string[] = [];
  let inputs: string[] = [];
  return {
    listTools: async () => ["get_capabilities", "get_status", "read_display", "read_display_text",
      "read_stack", "press_keys", "hold_key"].map(name => ({ name })),
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === "get_capabilities") return { model: "HP50g", keys: [] };
      if (name === "get_status") return { stackDepth: fixture.name === 'sqrt-169' ? Number(taps.includes('squareRoot')) : inputs.length || 1, shutdown: false, cpuIdle: true, keyboardPending: false };
      if (name === "hold_key") return { accepted: true, changed: true };
      if (name === "press_keys") {
        taps.push(...args.keys as string[]);
        if (fixture.name === "limit-sin") {
          const sequence = taps.join(" ");
          if (sequence.endsWith("power three enter")) inputs = ["(SIN(X)-X)/X^3"];
          if (sequence.endsWith("variable negate zero enter")) inputs.unshift("X=0");
          if (sequence.endsWith("four down enter down enter")) inputs = [];
        }
        return { accepted: args.keys };
      }
      if (name === "read_display_text") {
        if (inputs.length) return { available: true, text: "RAD XYZ DEC R= 'X'\n" +
          inputs.map((value, i) => `${i + 1}: ${value}`).reverse().join("\n") };
        return { available: true, text: fixture.finalDisplayText };
      }
      if (name === "read_stack") {
        if (inputs.length) return { available: true, depth: inputs.length, formula: inputs[Number(args.level) - 1] };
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
    // 历史记录的首轮只有分流结果。按新接口提供原题，保留后续模型响应和设备预期。
    const provider = scriptedProvider([
      interpretation(fixture.intent, fixture.routeText),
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
    assert.deepEqual(provider.requests[0].tools.map(tool => tool.name), ["interpret_request"]);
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
