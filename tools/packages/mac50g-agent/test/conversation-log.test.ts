import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { runAssistant } from "../src/assistant.js";
import {
  defaultConversationLogDirectory,
  openConversationLog,
} from "../src/conversation-log.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import type { LLMProvider, LLMResponse } from "../src/providers/provider.js";
import { answerManual } from "../src/manual-answer.js";
import { interpretation, manualFacts } from "./interpret-fixture.js";

type CompleteParams = Parameters<LLMProvider["complete"]>[0];
type ScriptedResponse = LLMResponse | ((request: CompleteParams) => LLMResponse);

function scriptedProvider(responses: ScriptedResponse[]): LLMProvider {
  return {
    name: "fake",
    model: "fake-model",
    listModels: async () => [],
    complete: async (request) => {
      const response = responses.shift();
      assert.ok(response, "缺少脚本化模型响应");
      return typeof response === "function" ? response(request) : response;
    },
  };
}

function fakeMCP(): MCPToolHandle {
  return {
    listTools: async () => [
      { name: "press_keys", description: "按键", inputSchema: { type: "object", properties: {} } },
      { name: "read_display_text", description: "读屏", inputSchema: { type: "object", properties: {} } },
      { name: "read_stack", description: "读栈", inputSchema: { type: "object", properties: {} } },
    ],
    callTool: async (name, args) => {
      if (name === "press_keys") return { accepted: args.keys };
      if (name === "lock_input") return { token: "test", locked: true };
      if (name === "read_display_text") return { available: true, text: "2" };
      if (name === "read_stack") return { available: true, objectType: "real", text: "2" };
      return { ok: true };
    },
    close: async () => {},
  };
}

async function readLogRecords(directory: string): Promise<Array<Record<string, any>>> {
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  const text = await readFile(join(directory, files[0]), "utf8");
  return text.trim().split("\n").map((line) => JSON.parse(line) as Record<string, any>);
}

test("对话记录写入 JSONL 文件并可按目录指定", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-conversation-log-"));
  try {
    const log = await openConversationLog({
      provider: "fake",
      model: "fake-model",
      intent: "测试",
    }, directory);
    log.write("custom", { value: 1 });
    await log.flush();
    const records = await readLogRecords(directory);
    assert.deepEqual(records.map((record) => record.type), ["run_start", "custom"]);
    assert.equal(records[0].provider, "fake");
    assert.equal(records[0].model, "fake-model");
    assert.equal(records[0].intent, "测试");
    assert.equal(typeof records[0].runId, "string");
    assert.ok(records[0].at);
    assert.equal(records[1].value, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("对话记录目录可用 MAC50G_AGENT_LOG_DIR 覆盖", () => {
  const previous = process.env.MAC50G_AGENT_LOG_DIR;
  try {
    process.env.MAC50G_AGENT_LOG_DIR = "/tmp/mac50g-log-override";
    assert.equal(defaultConversationLogDirectory(), "/tmp/mac50g-log-override");
  } finally {
    if (previous === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
    else process.env.MAC50G_AGENT_LOG_DIR = previous;
  }
});

test("计算器对话持久化路由、模型轮次、思考用量、工具结果与读回证据", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-conversation-calc-"));
  try {
    const intent = "用 HP 50g 输入 2";
    const provider = scriptedProvider([
      interpretation(intent),
      (request) => {
        request.callbacks?.onReasoningDelta?.("先按数字键");
        request.callbacks?.onModelFinish?.(false, { reasoningTokens: 11 });
        request.callbacks?.onTextDelta?.("准备按 2");
        return {
          kind: "tool_calls",
          calls: [{ id: "c1", name: "press_keys", arguments: { keys: ["two"] } }],
        };
      },
      (request) => {
        request.callbacks?.onTextDelta?.("结果是 2");
        return { kind: "final", text: "结果是 2" };
      },
    ]);
    const log = await openConversationLog({
      provider: provider.name,
      model: provider.model,
      intent,
    }, directory);
    const result = await runAssistant({
      provider,
      intent,
      openCalculator: async () => fakeMCP(),
      lookupManual: async () => ({
        mode: "keyword",
        results: [{
          source: "hp50g-users-guide-en.pdf", page: 42, printed_page: "1-13", start_line: null,
          kind: "text", text: "按数字键输入，按 ENTER 提交。",
        }],
      }),
      options: { settleMs: 0 },
      log,
    });
    await log.flush();
    assert.equal(result.answer, "结果是 2");
    const trace = await readLogRecords(directory);
    const contexts = trace.filter(r => r.type === "model_context");
    assert.deepEqual(contexts.map(r => [r.phase, r.iteration]), [["route", undefined], ["agent", 0], ["agent", 1]]);
    assert.doesNotMatch(JSON.stringify(trace), /先按数字键/);
    const records = trace.filter(r => r.type !== "model_context");
    assert.deepEqual(records.map((record) => record.type), [
      "run_start",
      "model_request", "model_response",
      "tool_start", "tool_result",
      "tool_start", "tool_result",
      "agent_setup",
      "model_request", "model_response",
      "tool_start", "tool_result",
      "model_request", "model_response",
      "evidence",
      "run_end",
    ]);
    assert.equal(records[1].phase, "route");
    assert.deepEqual(records[1].tools.map((tool: { name: string }) => tool.name), ["interpret_request"]);
    assert.equal(records[2].phase, "route");
    assert.deepEqual(records[2].response, interpretation(intent));
    assert.equal(records[2].decision, "calculator");
    assert.equal(records[3].phase, "agent");
    assert.equal(records[4].name, "prepare_calculator");
    assert.equal(records[5].phase, "agent");
    assert.equal(records[6].name, "search_hp50g_manual");
    assert.match(JSON.stringify(records[6].result), /按数字键输入/);
    assert.match(records[7].system, /HP 50g/);
    assert.ok(records[7].tools.some((tool: any) => tool.name === "press_keys"));
    assert.ok(records[7].tools.some((tool: any) => tool.name === "search_hp50g_manual"));
    assert.match(JSON.stringify(records[7].messages), /SQLite 操作手册片段/);
    assert.match(JSON.stringify(records[7].messages), /任务开始前的计算器状态/);
    assert.equal(records[7].options.maxIterations, 64);
    assert.equal(records[7].options.autoPrepare, true);
    assert.equal(records[9].modelMetrics.usage.reasoningTokens, 11);
    assert.equal(records[9].streamedText, "准备按 2");
    assert.deepEqual(records[9].response.calls[0], {
      id: "c1", name: "press_keys", arguments: { keys: ["two"] },
    });
    assert.equal(records[10].name, "press_keys");
    assert.equal(records[11].name, "press_keys");
    assert.deepEqual(records[11].result, { accepted: ["two"] });
    assert.equal(records[13].streamedText, "结果是 2");
    assert.equal(records[13].response.text, "结果是 2");
    assert.equal(records[14].verified, false);
    assert.equal(records[14].status, "readback");
    assert.equal(records[15].status, "ok");
    assert.equal(records[15].route, "calculator");
    assert.equal(records[15].result.answer, "结果是 2");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("助手记录分类和暂停结果，理解阶段不展示流式内容也不调用问答工具", async t => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-conversation-disabled-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const intent = "如何更换记忆电池？";
  const log = await openConversationLog({ provider: "fake", intent }, directory);
  const result = await runAssistant({
    provider: scriptedProvider([request => {
      request.callbacks?.onReasoningDelta?.("理解请求");
      request.callbacks?.onTextDelta?.("说明");
      return interpretation(intent, "manual");
    }]),
    intent, log,
    openCalculator: async () => assert.fail("不应连接计算器"),
    onEvent: () => assert.fail("不应展示中间内容"),
  });
  await log.flush();
  const records = await readLogRecords(directory);
  assert.deepEqual(records.map(r => r.type), ["run_start", "model_request", "model_context", "model_response", "run_end"]);
  assert.equal(records[2].phase, "route");
  assert.deepEqual(records[3].response, interpretation(intent, "manual"));
  assert.equal(records[3].decision, "manual");
  assert.equal(records[4].route, "unavailable");
  assert.equal(records[4].status, "ok");
  assert.deepEqual(records[4].result, result);
  assert.equal(result.verified, false);
});

test("助手在理解请求失败时记录错误和 run_end", async t => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-conversation-failed-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const intent = "输入 2";
  const log = await openConversationLog({ provider: "fake", intent }, directory);
  await assert.rejects(runAssistant({
    provider: scriptedProvider([() => { throw new Error("理解失败"); }]),
    intent, log,
    openCalculator: async () => assert.fail("不应连接计算器"),
  }), /理解失败/);
  await log.flush();
  const records = await readLogRecords(directory);
  assert.equal(records.at(-1)?.type, "run_end");
  assert.equal(records.at(-1)?.status, "error");
  assert.equal(records.at(-1)?.error.message, "理解失败");
});

test("独立手册模块持久化检索结果与模型答复", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-conversation-manual-"));
  try {
    const intent = "如何更换记忆电池？";
    const provider = scriptedProvider([
      (request) => {
        request.callbacks?.onReasoningDelta?.("引用第 1-2 页");
        request.callbacks?.onTextDelta?.("见手册 1-2。");
        return { kind: "final", text: "见手册 1-2。" };
      },
    ]);
    const log = await openConversationLog({
      provider: provider.name, model: provider.model, intent,
    }, directory);
    const result = await answerManual({
      provider,
      lookupManual: async () => ({
        mode: "keyword",
        results: [{
          source: "hp50g-users-guide-en.pdf", page: 31, printed_page: "1-2", start_line: null,
          kind: "text", text: "backup battery CR2032",
        }],
      }),
      log,
    }, manualFacts(intent));
    await log.flush();
    assert.equal(result.answer, "见手册 1-2。");
    const records = await readLogRecords(directory);
    assert.deepEqual(records.map((record) => record.type), [
      "run_start", "tool_start", "tool_result", "model_request", "model_context", "model_response",
    ]);
    assert.equal(records[2].name, "search_hp50g_manual");
    assert.match(JSON.stringify(records[3].messages), /backup battery CR2032/);
    assert.equal(records[3].phase, "manual");
    assert.doesNotMatch(JSON.stringify(records), /引用第 1-2 页/);
    assert.equal(records[5].streamedText, "见手册 1-2。");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("独立手册检索失败时记录工具错误", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-conversation-error-"));
  try {
    const intent = "如何更换记忆电池？";
    const log = await openConversationLog({
      provider: "fake", intent,
    }, directory);
    await assert.rejects(
      answerManual({
        provider: scriptedProvider([]),
        lookupManual: async () => { throw new Error("手册查询失败"); },
        log,
      }, manualFacts(intent)),
      /手册查询失败/,
    );
    await log.flush();
    const records = await readLogRecords(directory);
    const toolResult = records.find((record) => record.type === "tool_result");
    assert.equal(toolResult?.error, "手册查询失败");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
