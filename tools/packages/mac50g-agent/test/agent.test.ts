import assert from "node:assert/strict";
import { test } from "node:test";

import { runAgent, readDisplayContent } from "../src/agent.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import { toAnthropicMessages, toAnthropicTools } from "../src/providers/claude.js";
import { OpenAIProvider, toOpenAIMessages, toOpenAITools } from "../src/providers/openai.js";
import type {
  ConversationMessage,
  LLMProvider,
  LLMResponse,
  MCPToolInfo,
} from "../src/providers/provider.js";
import { buildSystemPrompt } from "../src/system-prompt.js";
import { extractKeys } from "../src/verify.js";
import { enterRPN } from "../src/rpn-entry.js";

class FakeMCP implements MCPToolHandle {
  toolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

  async listTools(): Promise<MCPToolInfo[]> {
    return [];
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    this.toolCalls.push({ name, args });
    if (name === "get_capabilities") {
      return { keys: ["one", "two", "multiply", "enter"] };
    }
    if (name === "read_display_text") {
      return { available: true, text: "1: 408", method: "glyph" };
    }
    if (name === "read_stack") {
      return { available: true, objectType: "real", text: "408" };
    }
    return { ok: true };
  }

  async close(): Promise<void> {}
}

class FakeLLMProvider implements LLMProvider {
  readonly name = "fake";

  constructor(
    private readonly responses: LLMResponse[],
    private readonly fallback?: LLMResponse,
  ) {}

  async complete(): Promise<LLMResponse> {
    return this.responses.shift() ?? this.fallback ?? { kind: "final", text: "done" };
  }

  async listModels(): Promise<string[]> {
    return [];
  }
}

test("toAnthropicTools 转换工具模式", () => {
  const tools = [
    { name: "get_status", description: "状态", inputSchema: { type: "object", properties: {} } },
  ];
  assert.deepEqual(toAnthropicTools(tools), [
    {
      name: "get_status",
      description: "状态",
      input_schema: { type: "object", properties: {} },
    },
  ]);
});

test("toOpenAITools 转换工具模式", () => {
  const tools = [
    { name: "get_status", description: "状态", inputSchema: { type: "object", properties: {} } },
  ];
  assert.deepEqual(toOpenAITools(tools), [
    {
      type: "function",
      function: {
        name: "get_status",
        description: "状态",
        parameters: { type: "object", properties: {} },
      },
    },
  ]);
});

test("buildSystemPrompt 包含键名与 RPN 指引", () => {
  const prompt = buildSystemPrompt({ keys: ["one", "multiply"] }, []);
  assert.match(prompt, /one multiply/);
  assert.match(prompt, /RPN/);
});

test("buildSystemPrompt 包含异常恢复指引（按 on 回主界面）", () => {
  const prompt = buildSystemPrompt({ keys: ["on", "one"] }, []);
  assert.match(prompt, /异常恢复/);
  assert.match(prompt, /按.*on/);
  assert.match(prompt, /已关机/);
  assert.match(prompt, /按 on 开机/);
});

test("buildSystemPrompt 包含组合键 hold_key 指引", () => {
  const prompt = buildSystemPrompt({ keys: ["leftShift", "soft1"] }, []);
  assert.match(prompt, /hold_key/);
  assert.match(prompt, /按住修饰键再按目标键/);
  assert.match(prompt, /hold_key\{leftShift,true\}/);
  assert.match(prompt, /cancel 一键释放/);
});

test("buildSystemPrompt 视觉模式包含截图指引", () => {
  const prompt = buildSystemPrompt({ keys: ["one"] }, [], true);
  assert.match(prompt, /read_display 获取屏幕截图/);
  assert.match(prompt, /多模态/);
  // 文本模式不应出现“看图”专属指引。
  const textPrompt = buildSystemPrompt({ keys: ["one"] }, [], false);
  assert.doesNotMatch(textPrompt, /read_display 获取屏幕截图/);
  assert.doesNotMatch(textPrompt, /多模态/);
});

test("readDisplayContent 把 pngBase64 转成 image 内容块", () => {
  const image = readDisplayContent({ pngBase64: "AAAA", width: 786, height: 480 });
  assert.deepEqual(image, [{ type: "image", mediaType: "image/png", data: "AAAA" }]);
  // 缺 pngBase64 时回退为文本。
  const text = readDisplayContent({ available: false });
  assert.equal(text[0].type, "text");
});

test("toAnthropicMessages 把 image 工具结果转成 image 块", () => {
  const messages = toAnthropicMessages([
    {
      role: "tool_result",
      toolCallId: "t1",
      name: "read_display",
      content: [{ type: "image", mediaType: "image/png", data: "AAAA" }],
    },
  ]);
  const block = messages[0] as { content: Array<{ type: string; content: unknown }> };
  assert.equal(block.content[0].type, "tool_result");
  const inner = block.content[0].content as Array<{ type: string; source?: unknown }>;
  assert.equal(inner[0].type, "image");
  assert.deepEqual(inner[0].source, {
    type: "base64",
    media_type: "image/png",
    data: "AAAA",
  });
});

test("toOpenAIMessages 把 image 工具结果转成 image_url 块", () => {
  const messages = toOpenAIMessages([
    {
      role: "tool_result",
      toolCallId: "t1",
      name: "read_display",
      content: [{ type: "image", mediaType: "image/png", data: "AAAA" }],
    },
  ]);
  const block = messages[0] as { role: string; content: Array<Record<string, unknown>> };
  assert.equal(block.role, "tool");
  assert.deepEqual(block.content[0], {
    type: "image_url",
    image_url: { url: "data:image/png;base64,AAAA" },
  });
});

test("extractKeys 提取按键序列", () => {
  assert.deepEqual(extractKeys({ keys: ["one", "multiply"] }), ["one", "multiply"]);
  assert.deepEqual(extractKeys({}), []);
  assert.deepEqual(extractKeys({ keys: [1, "two"] }), ["two"]);
});

test("runAgent 执行工具循环并读回证据", async () => {
  const mcp = new FakeMCP();
  const provider = new FakeLLMProvider([
    {
      kind: "tool_calls",
      calls: [
        { id: "c1", name: "press_keys", arguments: { keys: ["one", "two", "multiply"] } },
      ],
    },
    { kind: "final", text: "结果是 408" },
  ]);

  const result = await runAgent({
    provider,
    mcp,
    intent: "计算 12×34",
    options: { settleMs: 0, maxIterations: 4 },
  });

  assert.deepEqual(result.keys, ["one", "two", "multiply"]);
  assert.equal(result.answer, "结果是 408");
  assert.equal(result.displayText, "1: 408");
  assert.deepEqual(result.stack, { objectType: "real", text: "408" });
  assert.equal(result.verified, true);
  assert.equal(result.toolCallCount, 1);
});

test("runAgent 记录 hold_key 和弦到按键序列", async () => {
  const mcp = new FakeMCP();
  const provider = new FakeLLMProvider([
    {
      kind: "tool_calls",
      calls: [
        { id: "c1", name: "hold_key", arguments: { key: "leftShift", down: true } },
        { id: "c2", name: "press_keys", arguments: { keys: ["soft1"] } },
        { id: "c3", name: "hold_key", arguments: { key: "leftShift", down: false } },
      ],
    },
    { kind: "final", text: "完成" },
  ]);

  const result = await runAgent({
    provider,
    mcp,
    intent: "取左 Shift 的 F1 副功能",
    options: { settleMs: 0, maxIterations: 4 },
  });

  assert.deepEqual(result.keys, ["leftShift↓", "soft1", "leftShift↑"]);
  assert.equal(result.toolCallCount, 3);
});

test("runAgent 超过最大迭代次数抛错", async () => {
  const mcp = new FakeMCP();
  const provider = new FakeLLMProvider([], {
    kind: "tool_calls",
    calls: [{ id: "c1", name: "press_keys", arguments: { keys: ["one"] } }],
  });

  await assert.rejects(
    runAgent({
      provider,
      mcp,
      intent: "x",
      options: { settleMs: 0, maxIterations: 2 },
    }),
    /最大迭代次数/,
  );
});

test("runAgent 未设置最大迭代次数时不限轮数", async () => {
  const mcp = new FakeMCP();
  const responses: LLMResponse[] = Array.from({ length: 120 }, (_, index) => ({
    kind: "tool_calls",
    calls: [{ id: `c${index}`, name: "press_keys", arguments: { keys: ["one"] } }],
  }));
  responses.push({ kind: "final", text: "done" });
  const result = await runAgent({
    provider: new FakeLLMProvider(responses),
    mcp,
    intent: "长循环",
    options: { settleMs: 0 },
  });
  assert.equal(result.answer, "done");
  assert.equal(result.toolCallCount, 120);
});

class ToolListingMCP extends FakeMCP {
  async listTools(): Promise<MCPToolInfo[]> {
    return [
      { name: "read_display", description: "截图" },
      { name: "read_display_text", description: "读屏" },
      { name: "press_keys", description: "按键" },
    ];
  }
}

class RecordingLLM implements LLMProvider {
  readonly name = "recording";
  lastTools: MCPToolInfo[] = [];

  constructor(private readonly response: LLMResponse) {}

  async complete(
    params: Parameters<LLMProvider["complete"]>[0],
  ): Promise<LLMResponse> {
    this.lastTools = params.tools;
    return this.response;
  }

  async listModels(): Promise<string[]> {
    return [];
  }
}

test("runAgent 面向 LLM 的工具面排除 read_display 截图工具", async () => {
  const mcp = new ToolListingMCP();
  const provider = new RecordingLLM({ kind: "final", text: "完成" });

  await runAgent({
    provider,
    mcp,
    intent: "计算 1+1",
    options: { settleMs: 0, maxIterations: 2 },
  });

  const names = provider.lastTools.map((tool) => tool.name);
  assert.ok(!names.includes("read_display"), "文本模型不应拿到截图工具 read_display");
  assert.ok(names.includes("read_display_text"));
  assert.ok(names.includes("press_keys"));
});

test("runAgent 视觉模式保留 read_display 截图工具", async () => {
  const mcp = new ToolListingMCP();
  const provider = new RecordingLLM({ kind: "final", text: "完成" });

  await runAgent({
    provider,
    mcp,
    intent: "计算 1+1",
    options: { settleMs: 0, maxIterations: 2, vision: true },
  });

  const names = provider.lastTools.map((tool) => tool.name);
  assert.ok(names.includes("read_display"), "视觉模型应拿到截图工具 read_display");
  assert.ok(names.includes("read_display_text"));
});

const layout = {
  width: 131, height: 80,
  elements: [
    { text: "-32", x: 42, y: 18, width: 18, height: 8, inverted: true, selected: true,
      selectionBounds: { x: 41, y: 17, width: 19, height: 9 } },
    { text: "OK", x: 110, y: 73, width: 21, height: 7, inverted: true, selected: false, key: "soft6" },
  ],
  unrecognizedRegions: [{ x: 1, y: 33, width: 3, height: 4 }],
  mainRegionUnrecognizedRatio: 0.04,
};

class ScreenshotMCP extends FakeMCP {
  override async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (name === "read_display") {
      return { available: true, ...layout, pngBase64: "AAAA", text: "-32", pixelsBase64: "RAW", textBitmap: "###" };
    }
    if (name === "read_display_text") {
      return { available: true, ...layout, text: "-32" };
    }
    return super.callTool(name, args);
  }
}

class CapturingLLM implements LLMProvider {
  readonly name = "capturing";
  messagesSeen: ConversationMessage[][] = [];

  constructor(private readonly responses: LLMResponse[]) {}

  async complete(
    params: Parameters<LLMProvider["complete"]>[0],
  ): Promise<LLMResponse> {
    this.messagesSeen.push(params.messages);
    return this.responses.shift() ?? { kind: "final", text: "done" };
  }

  async listModels(): Promise<string[]> {
    return [];
  }
}

test("文字模型在初始状态和读屏工具中都收到完整布局", async () => {
  const provider = new CapturingLLM([
    { kind: "tool_calls", calls: [{ id: "r", name: "read_display_text", arguments: {} }] },
    { kind: "final", text: "完成" },
  ]);
  await runAgent({ provider, mcp: new ScreenshotMCP(), intent: "读出高亮项",
    options: { settleMs: 0, maxIterations: 4, autoPrepare: true, vision: false } });
  const initial = provider.messagesSeen[0].find((m) => m.role === "user");
  assert.ok(initial && initial.role === "user");
  assert.ok(initial.content.includes(JSON.stringify(layout)));
  const result = provider.messagesSeen[1].find((m) => m.role === "tool_result");
  assert.ok(result && typeof result.content === "string");
  assert.deepEqual(JSON.parse(result.content).elements, layout.elements);
});

test("视觉模型同时收到截图与同帧布局，不重复注入位图", async () => {
  const mcp = new ScreenshotMCP();
  const provider = new CapturingLLM([
    {
      kind: "tool_calls",
      calls: [{ id: "c1", name: "read_display", arguments: {} }],
    },
    { kind: "final", text: "看到屏幕了" },
  ]);

  await runAgent({
    provider,
    mcp,
    intent: "看屏幕",
    options: { settleMs: 0, maxIterations: 4, vision: true },
  });

  const second = provider.messagesSeen[1];
  const toolResult = second.find((m) => m.role === "tool_result");
  assert.ok(toolResult && toolResult.role === "tool_result");
  assert.deepEqual(toolResult.content, [
    { type: "image", mediaType: "image/png", data: "AAAA" },
    { type: "text", text: JSON.stringify({ text: "-32", ...layout }) },
  ]);
});

// 模拟 MCP 服务端 schema 校验：read_display_text 不接受 level 参数。
class StrictMCP extends FakeMCP {
  override async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (name === "read_display_text" && args["level"] !== undefined) {
      throw new Error(
        'MCP error -32602: Invalid arguments for tool read_display_text: Unrecognized key: "level"',
      );
    }
    return super.callTool(name, args);
  }
}

class MessageRecordingLLM implements LLMProvider {
  readonly name = "recording";
  lastMessages: Parameters<LLMProvider["complete"]>[0]["messages"] = [];

  constructor(private readonly responses: LLMResponse[]) {}

  async complete(
    params: Parameters<LLMProvider["complete"]>[0],
  ): Promise<LLMResponse> {
    this.lastMessages = params.messages;
    return this.responses.shift() ?? { kind: "final", text: "done" };
  }

  async listModels(): Promise<string[]> {
    return [];
  }
}

test("runAgent 工具调用失败时回喂错误并继续，不中断整轮", async () => {
  const mcp = new StrictMCP();
  const provider = new MessageRecordingLLM([
    {
      kind: "tool_calls",
      calls: [{ id: "bad", name: "read_display_text", arguments: { level: 1 } }],
    },
    { kind: "final", text: "结果是 408" },
  ]);

  const result = await runAgent({
    provider,
    mcp,
    intent: "计算 12×34",
    options: { settleMs: 0, maxIterations: 4 },
  });

  // 不中断，最终给出答复并读回证据。
  assert.equal(result.answer, "结果是 408");
  assert.equal(result.verified, true);
  // 错误作为 tool_result 回喂给模型，便于下一轮纠正。
  const toolResults = provider.lastMessages.filter((m) => m.role === "tool_result");
  assert.ok(
    toolResults.some(
      (m) => typeof m.content === "string" && m.content.includes("工具调用失败"),
    ),
    "工具错误应作为 tool_result 回喂给模型",
  );
});

test("操作提示词要求按模式选择 SQLite 步骤", () => {
  const prompt = buildSystemPrompt({ keys: ["on"] }, [{ name: "search_hp50g_manual" }]);
  assert.match(prompt, /当前模式能完成任务时保留该模式/);
  assert.match(prompt, /search_hp50g_manual/);
  assert.ok(!prompt.includes("list_hp50g_skills"));
  assert.ok(!prompt.includes("load_hp50g_skill"));
});

test("buildSystemPrompt 允许合并无分支连续按键并分块读屏", () => {
  const prompt = buildSystemPrompt({ keys: ["one"] }, [{ name: "search_hp50g_manual" }]);
  assert.match(prompt, /可合并为一次 press_keys 调用/);
  assert.match(prompt, /整段结束后再读回核对/);
  assert.match(prompt, /菜单跳转、模式切换、长度不确定的列表翻页或出错恢复时/);
  assert.match(prompt, /系统提示的分组按键策略执行/);
  assert.ok(!prompt.includes("不要一次注入过多按键"));
  assert.ok(!prompt.includes("每次 press_keys 后都要读屏"));
});

test("buildSystemPrompt 要求读回一致后及时结束", () => {
  const prompt = buildSystemPrompt({ keys: ["one"] }, []);
  assert.match(prompt, /仅在缺少结果证据时用一次 read_display_text 或 read_stack 读回核对/);
  assert.match(prompt, /立即给出最终答案/);
  assert.match(prompt, /不要重复完整计算或额外做数值验证/);
});

test("buildSystemPrompt 注入键位速查与常用菜单入口", () => {
  const prompt = buildSystemPrompt({ keys: ["one"] }, []);
  assert.match(prompt, /键位速查/);
  assert.match(prompt, /MTRW（矩阵书写器）=leftShift\+quote/);
  assert.match(prompt, /CAT（命令目录）=rightShift\+symbolic/);
  assert.match(prompt, /ALG=rightShift\+four（不是命令目录）/);
  assert.match(prompt, /subtract=− L:\(\)/);
  assert.match(prompt, /每个字母前都单独按一次 alpha/);
  assert.match(prompt, /leftShift add one zero space one zero enter/);
  assert.match(prompt, /rightShift\+backspace 是 CLEAR 清栈/);
  assert.ok(!prompt.includes("ALPHA 输入用 rightShift/alpha 同理"));
});

test("enter_rpn 将实际按键和 ROM 读回交给模型并计入运行轨迹", async () => {
  const keys: string[][] = [];
  let index = 0;
  let busyPolls = 0;
  const screen = "RAD XYZ DEC R= 'X'\n{HOME}\n1: 10\nF1: EDIT | F2: VIEW | F3: RCL | F4: STO | F5: PURGE | F6: CLEAR";
  const mcp: MCPToolHandle = {
    listTools: async () => ['press_keys', 'get_status', 'read_stack', 'read_display_text'].map(name => ({ name })),
    callTool: async (name, args) => {
      if (name === 'get_capabilities') return { keys: ['alpha', 'leftShift', 'add'] };
      if (name === 'get_status') {
        if (index === 3 && busyPolls++ < 2) {
          return { shutdown: false, cpuIdle: busyPolls === 1, keyboardPending: busyPolls === 1 };
        }
        return { shutdown: false, cpuIdle: true, keyboardPending: false };
      }
      if (name === 'read_display_text') return { available: true, text: screen };
      if (name === 'press_keys') {
        keys.push(args.keys as string[]);
        index++;
        return { accepted: args.keys, cancelled: false };
      }
      if (name === 'read_stack') {
        assert.ok(index !== 3 || busyPolls >= 3, '运算未完成时不得读取临时栈');
        return { available: true, objectType: 'integer', text: '10' };
      }
      throw new Error(name);
    },
    close: async () => {},
  };
  const provider = new FakeLLMProvider([
    ...['{10 10}', 'RANM', 'RANK'].map((value, i): LLMResponse => ({
      kind: 'tool_calls', calls: [{ id: String(i), name: 'enter_rpn', arguments: { value } }],
    })),
    { kind: 'final', text: '秩为 10' },
  ]);
  const result = await runAgent({ provider, mcp, intent: '生成随机 10 x 10 矩阵并计算其 rank',
    options: { settleMs: 0, maxIterations: 4 } });
  assert.deepEqual(keys, [
    ['leftShift', 'add', 'one', 'zero', 'space', 'one', 'zero', 'enter'],
    ['alpha', 'squareRoot', 'alpha', 'soft1', 'alpha', 'evaluate', 'alpha', 'history', 'enter'],
    ['alpha', 'squareRoot', 'alpha', 'soft1', 'alpha', 'evaluate', 'alpha', 'store', 'enter'],
  ]);
  assert.deepEqual(result.keys, keys.flat());
  assert.equal(result.verified, true);
  assert.equal(result.toolCallCount, 3);
});

test("enter_rpn 拒绝不支持的输入及非 RPN 主栈，不注入按键", async () => {
  const calls: string[] = [];
  const mcp: MCPToolHandle = {
    listTools: async () => [],
    callTool: async (name) => {
      calls.push(name);
      if (name === 'get_status') return { shutdown: false, cpuIdle: true, keyboardPending: false };
      if (name === 'read_display_text') return { available: true, text: 'RAD XYZ DEC ALG\nCALCULATOR MODES' };
      throw new Error(name);
    },
    close: async () => {},
  };
  await assert.rejects(enterRPN(mcp, "{10,10}", [], 0), /仅支持/);
  assert.deepEqual(calls, []);
  await assert.rejects(enterRPN(mcp, "RANK", [], 0), /RPN 主栈/);
  assert.deepEqual(calls, ['get_status', 'read_display_text']);
});

test("用户没有要求清栈时 prepare_calculator 不会注入清栈按键", async () => {
  const mcp = new FakeMCP();
  const provider = new FakeLLMProvider([
    {
      kind: "tool_calls",
      calls: [{ id: "p", name: "prepare_calculator", arguments: { clearStack: true } }],
    },
    { kind: "final", text: "408" },
  ]);
  const result = await runAgent({
    provider,
    mcp,
    intent: "计算 12×34",
    options: { settleMs: 0, autoPrepare: false, maxIterations: 3 },
  });
  assert.equal(result.answer, "408");
  assert.deepEqual(mcp.toolCalls.map((call) => call.name), [
    "get_capabilities", "read_display_text", "read_stack",
  ]);
});

test("OpenAI 未返回 reasoning_content 时不回传空字段", async () => {
  const stream = (async function* () {
    yield {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: "c1",
            function: { name: "press_keys", arguments: "{\"keys\":[\"one\"]}" },
          }],
        },
      }],
    };
    yield { choices: [{ finish_reason: "tool_calls", delta: {} }] };
  })();
  const client = {
    chat: { completions: { create: async () => stream } },
  } as unknown as ConstructorParameters<typeof OpenAIProvider>[0];
  const provider = new OpenAIProvider(client, "gpt-test", "openai");
  const response = await provider.complete({
    system: "",
    messages: [],
    tools: [],
    thinking: true,
  });
  if (response.kind !== "tool_calls") throw new Error("应当返回工具调用");
  assert.equal("replay" in response, false);

  const streamed = toOpenAIMessages([{
    role: "assistant",
    content: "",
    toolCalls: response.calls,
    ...(response.replay ? { replay: response.replay } : {}),
  }]);
  assert.equal("reasoning_content" in (streamed[0] ?? {}), false);
});

test("DeepSeek 思考响应把 reasoning_content 放进 final 的 replay", async () => {
  const stream = (async function* () {
    yield { choices: [{ delta: { reasoning_content: "先按 1" } }] };
    yield { choices: [{ finish_reason: "stop", delta: { content: "13" } }] };
  })();
  const client = {
    chat: { completions: { create: async () => stream } },
  } as unknown as ConstructorParameters<typeof OpenAIProvider>[0];
  const provider = new OpenAIProvider(client, "deepseek-test", "deepseek");
  const response = await provider.complete({
    system: "",
    messages: [],
    tools: [],
    thinking: true,
  });
  if (response.kind !== "final") throw new Error("应当返回最终答复");
  assert.equal(response.text, "13");
  assert.deepEqual(response.replay, { reasoningContent: "先按 1" });
});
