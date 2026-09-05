import assert from "node:assert/strict";
import { test } from "node:test";

import { runAgent } from "../src/agent.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import { toAnthropicTools } from "../src/providers/claude.js";
import { toOpenAITools } from "../src/providers/openai.js";
import type {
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
  assert.match(prompt, /低功耗睡眠/);
  assert.match(prompt, /不代表计算器关机/);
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
    toolResults.some((m) => m.content.includes("工具调用失败")),
    "工具错误应作为 tool_result 回喂给模型",
  );
});
