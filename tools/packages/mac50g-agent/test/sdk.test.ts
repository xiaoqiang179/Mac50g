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

// 仅替换 HTTP 传输，让 SDK 实际编码请求、解码事件流。
function fixture(name: ProviderName, ...replies: Response[]) {
  const requests: Request[] = [];
  const provider = createProvider(name, {
    apiKey: "test-key", baseURL,
    fetch: async (input, init) => {
      requests.push(new Request(input, init));
      const response = replies.shift();
      assert.ok(response, "模型调用次数超出预期");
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

test("OpenAI 传递工具定义，未产生推理时不补写推理，截图跟在工具结果之后", async () => {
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

test("Claude 回传原思考签名，图文留在对应的 tool_result", async () => {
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

test("DeepSeek 拼接多个工具参数片段，下一次请求保留推理和工具编号", async () => {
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

test("DeepSeek 分开推送思考和正文，追问时回放 reasoning_content", async () => {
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

test("输出被截断时拒绝返回残缺结果", async () => {
  await assert.rejects(fixture("openai", chat("length", { content: "4" })).provider.complete(prompt), /截断/);
  const partial = claude("max_tokens", [{ type: "text", text: "" }, { type: "text_delta", text: "4" }]);
  await assert.rejects(fixture("claude", partial).provider.complete(prompt), /截断/);
});

test("序列响应截断时即使收到完整 JSON 也不执行，正常终帧才交给回放", async t => {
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
  await assert.rejects(turn(), /截断/);
  await assert.rejects(turn(), /截断/);
  assert.equal(execute.mock.callCount(), 0);
  await turn();
  assert.equal(execute.mock.callCount(), 1);
  assert.deepEqual(execute.mock.calls[0].arguments[0], input);
  const tool = (await body(0)).tools[0].function;
  assert.equal(tool.name, "execute_sequence");
  assert.deepEqual(tool.parameters, sequenceTool.inputSchema);
});

test("未报告的用量保持未知，显式报告的零仍保留", async () => {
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

test("截断、工具解析失败与传输中断按终帧计数，空正文也保留推理用量", async () => {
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
  const run = () => requestModel({ log, provider }, { phase: "plan" }, prompt);
  await assert.rejects(run(), /截断/);
  await assert.rejects(run(), /无效的工具调用/);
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

test("流中断时只返回供应商的错误消息，不打印或携带原始请求", async t => {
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

test("取消信号传至正在进行的模型请求", async () => {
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

test("模型列表沿用自定义端点和对应的认证头", async () => {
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

test("模型只按对应接口的已知能力准入，拒绝未经核实的名称和跨供应商型号", () => {
  for (const [name, model] of [["deepseek", "deepseek-chat"], ["openai", "gpt-4o"],
    ["openai", "gpt-5-chat-latest"], ["claude", "claude-3-5-sonnet-latest"],
    ["claude", "deepseek-flash"], ["deepseek", "deepseek-v4-flash-custom"]] as const) {
    assert.throws(() => createProvider(name, { model, apiKey: "test" }), { code: "unsupported_reasoning_model" });
  }
});

test("全部调用阶段都开启思考，旧参数不能改变出站协议或补救预算", async () => {
  const steps = [
    { phase: "route", original: "读屏" }, { phase: "resolve" }, { phase: "plan" }, { phase: "manual" },
    { phase: "agent", iteration: 0 }, { phase: "agent", iteration: 1, recovery: true },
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

test("流式终帧与完整答复按相同口径报告推理和正文用量", async () => {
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

test("没有终止原因时不能执行已拼出的工具参数", async () => {
  const { provider } = fixture("deepseek", sse([{ choices: [{ index: 0, delta: {
    tool_calls: [{ index: 0, id: "s1", type: "function", function: { name: "read_stack", arguments: "{}" } }],
  } }] }]));
  await assert.rejects(provider.complete(prompt), { code: "model_request_failed" });
});

test("DeepSeek 回放字段不会作为上下文转发给其他供应商", async () => {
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

test("兼容服务若回报未准入型号，即使有可解析的工具调用也不能交给执行层", async () => {
  const { provider, requests } = fixture("openai", sse([
    { model: "gpt-4o", choices: [{ index: 0, delta: { tool_calls: [
      { index: 0, id: "key", type: "function", function: { name: screen.name, arguments: "{}" } },
    ] }, finish_reason: "tool_calls" }] },
  ]));
  await assert.rejects(provider.complete(prompt), { code: "unsupported_reasoning_model" });
  assert.equal(requests.length, 1);
});
