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
import type { LLMProvider, LLMResponse } from "../src/providers/provider.js";
import { answerText, countedFixture, operations } from "./sequence-host.js";

type CompleteParams = Parameters<LLMProvider["complete"]>[0];
type ScriptedResponse = LLMResponse | ((request: CompleteParams) => LLMResponse);

function scriptedProvider(responses: ScriptedResponse[]): LLMProvider {
  return {
    name: "fake",
    model: "fake-model",
    listModels: async () => [],
    complete: async (request) => {
      const response = responses.shift();
      assert.ok(response, "Missing scripted model response");
      return typeof response === "function" ? response(request) : response;
    },
  };
}

async function readLogRecords(directory: string): Promise<Array<Record<string, any>>> {
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  const text = await readFile(join(directory, files[0]), "utf8");
  return text.trim().split("\n").map((line) => JSON.parse(line) as Record<string, any>);
}

test("Write JSONL conversation logs to a configurable directory", async () => {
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

test("MAC50G_AGENT_LOG_DIR overrides the conversation log directory", () => {
  const previous = process.env.MAC50G_AGENT_LOG_DIR;
  try {
    process.env.MAC50G_AGENT_LOG_DIR = "/tmp/mac50g-log-override";
    assert.equal(defaultConversationLogDirectory(), "/tmp/mac50g-log-override");
  } finally {
    if (previous === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
    else process.env.MAC50G_AGENT_LOG_DIR = previous;
  }
});

test("Log sequence proposals, approvals, keys, model usage, and verified device readback", async t => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-conversation-calc-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const intent = "输入 2 再加自身";
  const host = await countedFixture();
  const provider = scriptedProvider([
    request => {
      request.callbacks?.onReasoningDelta?.("私有推理内容");
      request.callbacks?.onTransportRetry?.();
      request.callbacks?.onModelFinish?.(false, { reasoningTokens: 11 });
      return { kind: "tool_calls", calls: [{ id: "submit", name: "execute_sequence", arguments: { steps: operations } }] };
    },
    request => {
      assert.ok(!request.tools.some(t => t.name === "finish_task"));
      return answerText("相加得到 4。");
    },
  ]);
  const log = await openConversationLog({ provider: provider.name, model: provider.model, intent }, directory);
  const result = await runAssistant({
    provider, intent, log, openCalculator: async () => host.context.mcp,
    lookupHandbook: async () => assert.fail("The model did not request a manual"),
    sequenceReview: { async confirm() { return true; } },
  });
  await log.flush();
  assert.equal(result.answer, "相加得到 4。");
  assert.equal(result.verified, true);
  const trace = await readLogRecords(directory);
  assert.doesNotMatch(JSON.stringify(trace), /私有推理内容|local-only|nibblesBase64/);
  const events = (type: string) => trace.filter(row => row.type === type);
  assert.deepEqual(events("model_context").map(row => [row.phase, row.iteration]), [["agent", 1], ["agent", 2]]);
  assert.deepEqual(events("tool_start").map(row => row.name), ["execute_sequence"]);
  assert.deepEqual(events("tool_result").map(row => row.name), ["execute_sequence"]);
  assert.equal(events("manual_context").length, 0);
  const [first, last] = events("model_response");
  assert.equal(first.modelMetrics.usage.reasoningTokens, 11);
  assert.equal(first.modelMetrics.transportRetries, 1);
  assert.deepEqual(first.response.calls[0].arguments.steps, operations);
  assert.equal(last.response.kind, "final");
  assert.equal(last.response.text, result.answer);
  assert.equal(events("run_end")[0].result.answerDelivered, true);
  assert.equal(events("run_end")[0].result.verified, true);
  assert.equal(events("run_end")[0].result.completion, undefined);
  const approvals = events("sequence_stage").filter(row => row.stage === "approval");
  assert.deepEqual(approvals.map(row => row.status), ["started", "ok"]);
  const sends = events("device_step").filter(row => row.stage === "send");
  assert.ok(approvals[1].eventId < sends[0].eventId);
  assert.deepEqual(sends.map(row => row.keys), host.press());
  assert.equal(events("tool_result")[0].result.executed, 3);
  assert.equal(events("run_end").length, 1);
  const end = trace.at(-1)!;
  assert.deepEqual([end.type, end.route, end.status], ["run_end", "sequence", "ok"]);
  assert.equal(end.traceIndex.modelCalls, 2);
  assert.equal(end.traceIndex.transportRetries, 1);
  assert.equal(end.result.stack.text, "4");
  assert.deepEqual(end.result.keys, result.keys);
});

test("A failed model request ends the run without a lookup or fallback", async t => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-conversation-error-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const intent = "计算 1+1";
  const log = await openConversationLog({ provider: "fake", intent }, directory);
  await assert.rejects(runAssistant({
    intent, log, sequenceReview: { async confirm() { return assert.fail(); } },
    provider: scriptedProvider([() => { throw Error("model"); }]),
    lookupHandbook: async () => assert.fail("No lookup was requested"),
    openCalculator: async () => assert.fail("The calculator must remain closed"),
  }), { message: "model" });
  await log.flush();
  const trace = await readLogRecords(directory);
  assert.equal(trace.filter(row => row.type === "run_end").length, 1);
  assert.equal(trace.at(-1)?.status, "error");
  assert.equal(trace.at(-1)?.error.message, "model");
  assert.equal(trace.filter(row => row.type === "model_request").length, 1);
  assert.equal(trace.filter(row => row.type === "model_error").length, 1);
  assert.ok(!trace.some(row => row.type === "tool_start"));
});

test("A lookup failure returns a sanitized tool result and cannot initiate a fallback or device action", async t => {
  const directory = await mkdtemp(join(tmpdir(), "mac50g-manual-error-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const intent = "计算 1+1";
  const log = await openConversationLog({ provider: "fake", intent }, directory);
  const lookup = t.mock.fn(async () => { throw Error("private-error-marker"); });
  const result = await runAssistant({
    intent, log, sequenceReview: { async confirm() { return assert.fail(); } },
    provider: scriptedProvider([
      { kind: "tool_calls", calls: [{ id: "ref", name: "search_manual", arguments: { query: "ADD" } }] },
      request => {
        const last = request.messages.at(-1)!;
        assert.ok(last.role === "tool_result" && last.toolCallId === "ref");
        assert.match(JSON.stringify(last), /runtime_unavailable/);
        assert.doesNotMatch(JSON.stringify(last), /private-error-marker/);
        return answerText("手册暂时不可用。");
      },
    ]),
    lookupHandbook: lookup,
    openCalculator: async () => assert.fail("The calculator must remain closed"),
  });
  await log.flush();
  const trace = await readLogRecords(directory);
  assert.equal(result.status, "answered");
  assert.equal(result.verified, false);
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(trace.filter(row => row.type === "run_end").length, 1);
  assert.equal(trace.filter(row => row.type === "model_request").length, 2);
  assert.ok(!trace.some(row => row.type === "model_error"));
  assert.doesNotMatch(JSON.stringify(trace), /private-error-marker/);
});
