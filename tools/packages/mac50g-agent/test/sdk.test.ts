import assert from "node:assert/strict";
import { test } from "node:test";
import { createProvider, type ProviderName } from "../src/providers/factory.js";
import type { LLMProvider } from "../src/providers/provider.js";
import { requestModel, type ModelMetrics } from "../src/run-steps.js";
import { sequenceTool } from "../src/sequence/input.js";
import { SequenceReplay } from "../src/sequence/replay.js";

const baseURL = "https://mock.invalid/proxy/";
const screen = { name: "read_display", description: "截图", inputSchema: { type: "object", properties: {} } };
const prompt = {
  system: "助手", messages: [{ role: "user", content: "读屏" }], tools: [screen],
} satisfies Parameters<LLMProvider["complete"]>[0];

// Stub only the HTTP transport so the SDK encodes requests and decodes the event stream.
function fixture(name: ProviderName, ...replies: Response[]) {
  const requests: Request[] = [];
  const provider = createProvider(name, {
    apiKey: "test-key", baseURL,
    fetch: async (input, init) => {
      requests.push(new Request(input, init));
      const response = replies.shift();
      assert.ok(response, "Unexpected model call");
      return response;
    },
  });
  return { provider, requests, body: async (i: number) => JSON.parse(await requests[i]!.text()) };
}

function sse(events: Record<string, unknown>[], end = "") {
  const data = events.map(event =>
    (event.type ? `event: ${event.type}\n` : "") + `data: ${JSON.stringify(event)}\n\n`);
  return new Response(data.join("") + end, { headers: { "content-type": "text/event-stream" } });
}

function chat(reason: string, ...deltas: object[]) {
  return sse([
    ...deltas.map(delta => ({ choices: [{ index: 0, delta }] })),
    { choices: [{ index: 0, delta: {}, finish_reason: reason }] },
  ], "data: [DONE]\n\n");
}

function claude(reason: string, ...blocks: [object, ...object[]][]) {
  return sse([
    { type: "message_start", message: { id: "m1", role: "assistant", usage: { input_tokens: 2 } } },
    ...blocks.flatMap(([content_block, ...deltas], index) => [
      { type: "content_block_start", index, content_block },
      ...deltas.map(delta => ({ type: "content_block_delta", index, delta })),
      { type: "content_block_stop", index },
    ]),
    { type: "message_delta", delta: { stop_reason: reason }, usage: { output_tokens: 3 } },
    { type: "message_stop" },
  ]);
}

async function readScreen(provider: LLMProvider) {
  const call = await provider.complete(prompt);
  assert.equal(call.kind, "tool_calls");
  assert.deepEqual(call.calls, [{ name: screen.name, id: "t1", arguments: {} }]);
  const result = await provider.complete({
    ...prompt,
    messages: [
      ...prompt.messages,
      { role: "assistant", content: "", toolCalls: call.calls, replay: call.replay },
      { role: "tool_result", name: screen.name, toolCallId: "t1", content: [
        { type: "image", mediaType: "image/png", data: "AAAA" },
        { type: "text", text: "1: 42" },
      ] },
    ],
  });
  assert.equal(result.kind, "final");
  assert.equal(result.text, "42");
}

test("OpenAI sends tool definitions, omits absent reasoning, and places screenshots after results", async () => {
  const { provider, body, requests } = fixture("openai", chat("tool_calls",
    { tool_calls: [{ index: 0, id: "t1", type: "function", function: { name: screen.name, arguments: "{" } }] },
    { tool_calls: [{ index: 0, function: { arguments: "}" } }] },
  ), chat("stop", { content: "42" }));
  await readScreen(provider);
  assert.equal(requests[0]!.url, baseURL + "chat/completions");
  const request = await body(0);
  assert.equal(request.reasoning_effort, "medium");
  assert.equal(request.max_completion_tokens, 16384);
  assert.equal("max_tokens" in request, false);
  assert.equal(request.stream_options.include_usage, true);
  assert.deepEqual(request.tools[0].function.parameters, screen.inputSchema);
  const [assistant, result, image] = (await body(1)).messages.slice(-3);
  assert.equal(assistant.role, "assistant");
  assert.equal("reasoning_content" in assistant, false);
  assert.equal(result.tool_call_id, "t1");
  assert.match(result.content, /1: 42/);
  assert.equal(image.role, "user");
  assert.equal(image.content.find((part: { type: string }) => part.type === "image_url")?.image_url.url,
    "data:image/png;base64,AAAA");
});

test("Claude replays the original thinking signature and keeps text and images in the matching tool_result", async () => {
  const { provider, body, requests } = fixture("claude", claude("tool_use",
    [{ type: "thinking", thinking: "" }, { type: "thinking_delta", thinking: "查屏" },
      { type: "signature_delta", signature: "signed" }],
    [{ type: "tool_use", name: screen.name, id: "t1", input: {} },
      { type: "input_json_delta", partial_json: "{}" }],
  ), claude("end_turn", [{ type: "text", text: "" }, { type: "text_delta", text: "42" }]));
  await readScreen(provider);
  assert.equal(requests[0]!.url, baseURL + "v1/messages");
  const request = await body(0);
  assert.equal(request.max_tokens, 16384);
  assert.deepEqual(request.thinking, { type: "enabled", budget_tokens: 4096 });
  assert.deepEqual(request.tools[0].input_schema, screen.inputSchema);
  const [assistant, user] = (await body(1)).messages.slice(-2);
  assert.deepEqual(assistant.content[0], { type: "thinking", thinking: "查屏", signature: "signed" });
  assert.equal(assistant.content[1].id, "t1");
  const result = user.content[0];
  assert.equal(result.type, "tool_result");
  assert.equal(result.tool_use_id, "t1");
  assert.deepEqual(result.content[0].source, { type: "base64", media_type: "image/png", data: "AAAA" });
  assert.equal(result.content[1].text, "1: 42");
});

test("DeepSeek assembles fragmented tool arguments and preserves reasoning and call IDs on the next request", async () => {
  const tools = [{ name: "read_stack", inputSchema: {
    type: "object", properties: { level: { type: "integer" } }, required: ["level"],
  } }];
  const { provider, body } = fixture("deepseek", chat("tool_calls",
    { reasoning_content: "查栈" },
    { tool_calls: [{ index: 0, id: "s1", type: "function", function: { name: "read_stack", arguments: '{"level":' } }] },
    { tool_calls: [{ index: 0, function: { arguments: "2}" } }] },
  ), chat("stop", { content: "42" }));
  const call = await provider.complete({ ...prompt, tools });
  assert.equal(call.kind, "tool_calls");
  assert.deepEqual(call.calls, [{ id: "s1", name: "read_stack", arguments: { level: 2 } }]);
  await provider.complete({ ...prompt, tools, messages: [
    ...prompt.messages,
    { role: "assistant", content: "", toolCalls: call.calls, replay: call.replay },
    { role: "tool_result", name: "read_stack", toolCallId: "s1", content: "42" },
  ] });
  const [assistant, result] = (await body(1)).messages.slice(-2);
  assert.equal(assistant.reasoning_content, "查栈");
  assert.equal(assistant.tool_calls[0].id, result.tool_call_id);
});

test("DeepSeek streams reasoning and text separately and replays reasoning_content on follow-up", async () => {
  const { provider, body } = fixture("deepseek",
    chat("stop", { reasoning_content: "查屏" }, { content: "4" }, { content: "2" }),
    chat("stop", { content: "是" }));
  const text: string[] = [], reasoning: string[] = [];
  const first = await provider.complete({ ...prompt, callbacks: {
    onTextDelta: part => text.push(part), onReasoningDelta: part => reasoning.push(part),
  } });
  assert.equal(first.kind, "final");
  assert.equal(first.text, "42");
  assert.deepEqual(text, ["4", "2"]);
  assert.deepEqual(reasoning, ["查屏"]);
  assert.equal(first.replay?.reasoningContent, "查屏");
  assert.equal((await body(0)).thinking.type, "enabled");
  await provider.complete({ ...prompt, messages: [
    ...prompt.messages,
    { role: "assistant", content: first.text, toolCalls: [], replay: first.replay },
    { role: "user", content: "是整数吗？" },
  ] });
  assert.equal((await body(1)).messages.at(-2).reasoning_content, "查屏");
});

test("Only a normal stop with visible text and no tool call delivers a model answer", async () => {
  const { provider } = fixture("deepseek",
    chat("stop", { content: "The display " }, { content: "shows GRD." }),
    chat("tool_calls", { content: "Unfinished" }),
    chat("stop", { content: "  " }),
    chat("tool_calls", { content: "Progress" }, { tool_calls: [
      { index: 0, id: "s1", type: "function", function: { name: screen.name, arguments: "{}" } },
    ] }),
    sse([{ choices: [{ index: 0, delta: { content: "Disconnected" } }] }]),
  );
  const answer = await provider.complete(prompt);
  assert.equal(answer.kind, "final");
  assert.equal(answer.text, "The display shows GRD.");
  await assert.rejects(provider.complete(prompt), { code: "model_request_failed" });
  await assert.rejects(provider.complete(prompt), { code: "model_request_failed" });
  const action = await provider.complete(prompt);
  assert.equal(action.kind, "tool_calls");
  assert.equal(action.calls[0].name, screen.name);
  await assert.rejects(provider.complete(prompt), { code: "model_request_failed" });
});

test("Reject partial output on truncation", async () => {
  await assert.rejects(fixture("openai", chat("length", { content: "4" })).provider.complete(prompt), { code: 'model_truncated', message: /output limit/ });
  const partial = claude("max_tokens", [{ type: "text", text: "" }, { type: "text_delta", text: "4" }]);
  await assert.rejects(fixture("claude", partial).provider.complete(prompt), { code: 'model_truncated', message: /output limit/ });
});

test("Block truncated sequences even with complete JSON and replay only after a normal final frame", async t => {
  const input = { steps: [{ cmd: "PR1" }] };
  const delta = { tool_calls: [{ index: 0, id: "seq", type: "function",
    function: { name: sequenceTool.name, arguments: JSON.stringify(input) } }] };
  const { provider, body } = fixture("deepseek", chat("length", { reasoning_content: "..." }),
    chat("length", delta), chat("tool_calls", delta));
  const replay = new SequenceReplay([]);
  const execute = t.mock.method(replay, "execute");
  async function turn() {
    const { response } = await requestModel({ provider }, { phase: "agent", iteration: 1 },
      { ...prompt, tools: [sequenceTool] });
    if (response.kind === "tool_calls") {
      for (const call of response.calls) await replay.execute(call.arguments);
    }
  }
  await assert.rejects(turn(), { code: 'model_truncated', message: /output limit/ });
  await assert.rejects(turn(), { code: 'model_truncated', message: /output limit/ });
  assert.equal(execute.mock.callCount(), 0);
  await turn();
  assert.equal(execute.mock.callCount(), 1);
  assert.deepEqual(execute.mock.calls[0].arguments[0], input);
  const tool = (await body(0)).tools[0].function;
  assert.equal(tool.name, "execute_sequence");
  assert.deepEqual(tool.parameters, sequenceTool.inputSchema);
});

test("Keep missing usage unknown and retain reported zeros", async () => {
  const { provider } = fixture("openai", sse([
    { choices: [{ index: 0, delta: { content: "42" }, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 9, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 0 } } },
  ]));
  let finished = false;
  await provider.complete({ ...prompt, callbacks: {
    onModelFinish(truncated, usage) {
      finished = true;
      assert.equal(truncated, false);
      assert.equal(usage?.reasoningTokens, undefined);
      assert.equal(usage?.cachedInputTokens, 0);
    },
  } });
  assert.equal(finished, true);
});

test("Count truncation, tool parse failures, and disconnects by final frame and keep reasoning usage for empty replies", async () => {
  const records: ModelMetrics[] = [];
  const log = {
    runId: "test", file: "", async flush() {},
    write(type: string, data?: Record<string, unknown>) {
      if (type === "model_error") records.push(data?.modelMetrics as ModelMetrics);
    },
  };
  const { provider, requests } = fixture("deepseek", sse([
    { choices: [{ index: 0, delta: { reasoning_content: "思考" }, finish_reason: "length" }] },
    { choices: [], usage: { prompt_tokens: 80, prompt_cache_hit_tokens: 64, completion_tokens: 6144,
      completion_tokens_details: { reasoning_tokens: 6144 } } },
  ]), chat("tool_calls", { tool_calls: [{ index: 0, id: "bad", type: "function",
    function: { name: screen.name, arguments: "{" } }] }), sse([
    { choices: [{ index: 0, delta: { content: "半条" } }] }, { error: { message: "中断" } },
  ]));
  const run = () => requestModel({ log, provider }, { phase: "agent", iteration: 1 }, prompt);
  await assert.rejects(run(), { code: 'model_truncated', message: /output limit/ });
  await assert.rejects(run(), { code: 'model_request_failed', message: /invalid tool call/ });
  await assert.rejects(run(), /中断/);
  assert.equal(requests.length, 3);
  const common = { responded: true, recovery: false, transportRetries: 0, truncated: false };
  assert.deepEqual(records, [
    { ...common, truncated: true, usage: { inputTokens: 80, cachedInputTokens: 64,
      outputTokens: 6144, reasoningTokens: 6144, textTokens: 0 } },
    common,
    { ...common, responded: false },
  ]);
});

test("Stream failures expose only the provider message without logging or returning the original request", async t => {
  const printed = t.mock.method(console, "error", () => {});
  const error = { type: "overloaded_error", message: "服务繁忙", param: { apiKey: "test-key" } };
  const openai = sse([{ choices: [{ delta: { content: "正在读取" } }] }, { error }]);
  const anthropic = sse([
    { type: "message_start", message: { id: "m1", role: "assistant", usage: { input_tokens: 2 } } },
    { type: "error", error },
  ]);
  for (const { provider } of [fixture("openai", openai), fixture("claude", anthropic)]) {
    await assert.rejects(provider.complete(prompt), cause => {
      assert.ok(cause instanceof Error);
      assert.equal(cause.message, "服务繁忙");
      assert.equal(cause.cause, undefined);
      assert.doesNotMatch(JSON.stringify(cause), /test-key/);
      return true;
    });
  }
  assert.equal(printed.mock.callCount(), 0);
});

test("Propagate cancellation to an in-flight model request", async () => {
  const controller = new AbortController();
  const provider = createProvider("openai", {
    apiKey: "test-key", baseURL,
    fetch: async (input, init) => {
      const { signal } = new Request(input, init);
      controller.abort();
      signal.throwIfAborted();
      return chat("stop", { content: "过期结果" });
    },
  });
  await assert.rejects(provider.complete({ ...prompt, signal: controller.signal }), { name: "AbortError" });
});

test("Model listing uses the custom endpoint and its authentication headers", async () => {
  for (const name of ["openai", "deepseek", "claude"] as const) {
    const ids = { openai: ["gpt-5-mini", "gpt-5"], claude: ["claude-haiku-4-5-20251001", "claude-sonnet-4-6"],
      deepseek: ["deepseek-flash", "deepseek-v4-pro"] }[name];
    const { provider, requests } = fixture(name, Response.json({
      data: [ids[1], "gpt-4o", "unknown", ids[0], ids[0]].map(id => ({ id })),
    }));
    assert.deepEqual(await provider.listModels(), ids);
    const request = requests[0]!;
    assert.equal(request.url, baseURL + (name === "claude" ? "v1/models" : "models"));
    if (name === "claude") assert.equal(request.headers.get("x-api-key"), "test-key");
    else assert.equal(request.headers.get("authorization"), "Bearer test-key");
  }
});

test("Admit only known API capabilities and reject unverified or cross-provider models", () => {
  for (const [name, model] of [["deepseek", "deepseek-chat"], ["openai", "gpt-4o"],
    ["openai", "gpt-5-chat-latest"], ["claude", "claude-3-5-sonnet-latest"],
    ["claude", "deepseek-flash"], ["deepseek", "deepseek-v4-flash-custom"]] as const) {
    assert.throws(() => createProvider(name, { model, apiKey: "test" }), { code: "unsupported_reasoning_model" });
  }
});

test("Initial calls and recovery enable reasoning despite legacy settings and preserve the recovery budget", async () => {
  const steps = [
    { phase: "agent", iteration: 1 }, { phase: "agent", iteration: 2, recovery: true },
  ] as const;
  const { provider, body } = fixture("deepseek", ...steps.map(() => chat("stop", { content: "42" })));
  const legacy = { ...prompt, thinking: false };
  for (const [i, step] of steps.entries()) {
    await requestModel({ provider }, step, legacy);
    const wire = await body(i);
    assert.equal(wire.model, "deepseek-flash");
    assert.deepEqual(wire.thinking, { type: "enabled" });
    assert.equal(wire.max_tokens, 16384);
  }
});

test("Streaming final frames and full responses report reasoning and text usage consistently", async () => {
  const { provider } = fixture("deepseek", sse([
    { choices: [{ index: 0, delta: { content: "42" }, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 80, prompt_cache_hit_tokens: 0, completion_tokens: 42,
      completion_tokens_details: { reasoning_tokens: 40 } } },
  ]));
  const expected = { inputTokens: 80, cachedInputTokens: 0, outputTokens: 42, reasoningTokens: 40, textTokens: 2 };
  let finish;
  const result = await provider.complete({ ...prompt, callbacks: { onModelFinish(_, usage) { finish = usage; } } });
  assert.deepEqual(finish, expected);
  assert.deepEqual(result.usage, expected);
});

test("Never execute assembled tool arguments without a finish reason", async () => {
  const { provider } = fixture("deepseek", sse([{ choices: [{ index: 0, delta: {
    tool_calls: [{ index: 0, id: "s1", type: "function", function: { name: "read_stack", arguments: "{}" } }],
  } }] }]));
  await assert.rejects(provider.complete(prompt), { code: "model_request_failed" });
});

test("Keep DeepSeek replay fields out of requests to other providers", async () => {
  for (const { provider, body } of [
    fixture("openai", chat("stop", { content: "42" })),
    fixture("claude", claude("end_turn", [{ type: "text", text: "" }, { type: "text_delta", text: "42" }])),
  ]) {
    await provider.complete({ ...prompt, messages: [
      ...prompt.messages,
      { role: "assistant", content: "42", toolCalls: [], replay: { reasoningContent: "旧模型推理" } },
      { role: "user", content: "继续" },
    ] });
    assert.doesNotMatch(JSON.stringify((await body(0)).messages), /旧模型推理|reasoning_content/);
  }
});

test("Block parseable tool calls when a compatible endpoint reports an unapproved model", async () => {
  const { provider, requests } = fixture("openai", sse([
    { model: "gpt-4o", choices: [{ index: 0, delta: { tool_calls: [
      { index: 0, id: "key", type: "function", function: { name: screen.name, arguments: "{}" } },
    ] }, finish_reason: "tool_calls" }] },
  ]));
  await assert.rejects(provider.complete(prompt), { code: "unsupported_reasoning_model" });
  assert.equal(requests.length, 1);
});
