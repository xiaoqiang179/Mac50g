import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { runAgent, readDisplayContent } from "../src/agent.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import { toAnthropicMessages, toAnthropicTools } from "../src/providers/claude.js";
import { toOpenAIMessages, toOpenAITools } from "../src/providers/openai.js";
import type {
  ConversationMessage,
  LLMProvider,
  LLMResponse,
  MCPToolInfo,
} from "../src/providers/provider.js";
import { buildSystemPrompt } from "../src/system-prompt.js";
import { extractKeys } from "../src/verify.js";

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

class ScreenshotMCP extends FakeMCP {
  override async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (name === "read_display") {
      return { available: true, width: 786, height: 480, pngBase64: "AAAA" };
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

test("runAgent 视觉模式把 read_display 结果作为图片注入消息", async () => {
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

test("buildSystemPrompt 在存在技能工具时包含章节技能指引", () => {
  const prompt = buildSystemPrompt(
    { keys: ["on", "one"] },
    [{ name: "list_hp50g_skills", description: "x" }],
  );
  assert.match(prompt, /list_hp50g_skills/);
  assert.match(prompt, /load_hp50g_skill/);
  // 没有技能工具时不出现技能指引，避免误导。
  const bare = buildSystemPrompt({ keys: [] }, []);
  assert.ok(!bare.includes("list_hp50g_skills"));
});

test("runAgent 提供技能工具并按需加载，不误发到 MCP", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mac50g-skills-agent-"));
  try {
    await writeFile(
      join(dir, "hp50g-ch03-real-numbers.md"),
      `---
name: hp50g-ch03-real-numbers
description: "实数四则与函数"
---
# 实数计算
真实ROM请用 press_keys 输入实数的四则与函数。
`,
      "utf8",
    );
    const mcp = new FakeMCP();
    const provider = new MessageRecordingLLM([
      {
        kind: "tool_calls",
        calls: [
          { id: "s1", name: "list_hp50g_skills", arguments: {} },
        ],
      },
      {
        kind: "tool_calls",
        calls: [
          { id: "s2", name: "load_hp50g_skill", arguments: { name: "hp50g-ch03-real-numbers" } },
        ],
      },
      { kind: "final", text: "完成" },
    ]);

    const result = await runAgent({
      provider,
      mcp,
      intent: "计算实数",
      options: { settleMs: 0, maxIterations: 6, skillsDir: dir },
    });

    assert.equal(result.answer, "完成");
    // 技能工具在本地处理，不应发给 MCP。
    assert.ok(!mcp.toolCalls.some((c) => c.name === "list_hp50g_skills"));
    assert.ok(!mcp.toolCalls.some((c) => c.name === "load_hp50g_skill"));

    const toolResults = provider.lastMessages.filter((m) => m.role === "tool_result");
    assert.ok(
      toolResults.some(
        (m) => typeof m.content === "string" && m.content.includes("hp50g-ch03-real-numbers"),
      ),
      "list_hp50g_skills 应返回技能目录",
    );
    assert.ok(
      toolResults.some(
        (m) =>
          typeof m.content === "string" &&
          m.content.includes("press_keys") &&
          m.content.includes("实数四则"),
      ),
      "load_hp50g_skill 应返回技能正文",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
