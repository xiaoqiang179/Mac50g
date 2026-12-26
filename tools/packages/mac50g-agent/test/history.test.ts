import assert from "node:assert/strict";
import { test } from "node:test";

import { runAssistant } from "../src/assistant.js";
import { boundTranscript, routeUserContent, sequenceHistory } from "../src/history.js";
import { createSequenceLedger } from "../src/sequence/ledger.js";
import { fixture, operations } from "./sequence-host.js";
import type { LLMProvider } from "../src/providers/provider.js";

test("Resume includes popped readings and cumulative step numbers without raw object IDs or unexecuted steps", async () => {
  const f = await fixture();
  const ledger = createSequenceLedger(f.initial, () => f.state);
  const [fresh, lcd] = sequenceHistory("引用已有对象", ledger.progress(), f.initial);
  assert.equal(fresh.type, "text");
  assert.match(fresh.text, /^This is a new task\./);
  assert.doesNotMatch(fresh.text.split("\n")[0], /\p{Script=Han}/u);
  assert.equal(JSON.parse(fresh.text.split("\n")[1]).intent, "引用已有对象");
  assert.deepEqual(lcd, f.initial.frame!.lcd);
  await f.run(operations, { sequence: ledger.authorization() });
  const [context] = sequenceHistory("原题", ledger.progress(), f.initial);
  assert.equal(context.type, "text");
  assert.match(context.text, /^Resume the original task\./);
  assert.doesNotMatch(context.text.split("\n")[0], /\p{Script=Han}/u);
  const data = JSON.parse(context.text.slice(context.text.indexOf("\n") + 1));
  assert.equal(data.intent, "原题");
  assert.deepEqual(data.confirmed, operations);
  assert.deepEqual(data.receipts.map((r: { step: number; stack: typeof data.stack }) =>
    [r.step, r.stack.levels[0].value]), [[1, "2"], [2, "2"], [3, "4"]]);
  assert.equal(data.stack.levels[0].value, "4");
  assert.doesNotMatch(context.text, /identities|permit|sessionID|writeID|rawBase64|nibblesBase64|local-only/);
});

test("History retains only visible text and drops old turns", () => {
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
    "Recent conversation:\nAssistant: 结果是 2\n\nCurrent request: 再加 1");
});

test("History starts with a user message after turn or character limits", () => {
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

test("Merge clarification with visible history and exclude tool traces, approvals, and private client fields", async () => {
  const intent = "再加 1";
  const requests: Parameters<LLMProvider["complete"]>[0][] = [];
  const unused = async (): Promise<never> => assert.fail("Clarification must skip approval and device access");
  const result = await runAssistant({
    intent, sequenceReview: { confirm: unused }, openCalculator: unused,
    history: [
      { role: "user", content: "计算 2" },
      { role: "assistant", content: "结果是 2", reasoningContent: "私有签名", approved: true },
      { role: "tool", content: "press_keys" },
    ],
    provider: {
      name: "fake", listModels: async () => [],
      async complete(request) {
        requests.push(request);
        return { kind: "tool_calls", calls: [{ id: "ask", name: "ask_user", arguments: { question: "加到哪个值？" } }] };
      },
    },
  });
  assert.equal(result.status, "awaiting_confirmation");
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].messages, [{ role: "user", content: "Recent conversation:\nUser: 计算 2\nAssistant: 结果是 2\n\nCurrent request: 再加 1" }]);
  assert.ok(requests[0].tools.some(t => t.name === "execute_sequence"));
});

test("Trace client filtering, server trimming, and retained text separately without adding summaries to history", async () => {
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
