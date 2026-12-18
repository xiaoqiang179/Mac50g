import OpenAI from "openai";
import type {
  ContentPart,
  ConversationMessage,
  LLMProvider,
  LLMResponse,
  MCPToolInfo,
  ToolCall,
} from "./provider.js";

export function toOpenAITools(tools: MCPToolInfo[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description ?? "",
      parameters: tool.inputSchema ?? { type: "object", properties: {} },
    },
  }));
}

function toOpenAIContentPart(part: ContentPart): Record<string, unknown> {
  if (part.type === "text") {
    return { type: "text", text: part.text };
  }
  return {
    type: "image_url",
    image_url: { url: `data:${part.mediaType};base64,${part.data}` },
  };
}

export function toOpenAIMessages(
  messages: ConversationMessage[],
): Record<string, unknown>[] {
  return messages.map((message) => {
    if (message.role === "user") {
      return { role: "user", content: message.content };
    }
    if (message.role === "assistant") {
      if (message.toolCalls.length === 0) {
        return {
          role: "assistant",
          content: message.content,
          ...(message.replay?.reasoningContent
            ? { reasoning_content: message.replay.reasoningContent }
            : {}),
        };
      }
      return {
        role: "assistant",
        content: message.content || null,
        ...(message.replay?.reasoningContent !== undefined
          ? { reasoning_content: message.replay.reasoningContent }
          : {}),
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: {
            name: call.name,
            arguments: JSON.stringify(call.arguments),
          },
        })),
      };
    }
    return {
      role: "tool",
      tool_call_id: message.toolCallId,
      content: typeof message.content === "string"
        ? message.content
        : message.content.map(toOpenAIContentPart),
    };
  });
}

function parseArguments(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || "{}") as Record<string, unknown>;
  } catch {
    // 参数解析失败时按空参数处理，交由宿主校验。
    return {};
  }
}

interface PendingToolCall {
  id: string;
  name: string;
  arguments: string;
}

export class OpenAIProvider implements LLMProvider {
  constructor(
    private readonly client: OpenAI,
    readonly model: string,
    readonly name: string = "openai",
  ) {}

  async listModels(): Promise<string[]> {
    const list = await this.client.models.list();
    return list.data
      .map((m) => m.id)
      .filter((id): id is string => typeof id === "string");
  }

  async complete(params: {
    system: string;
    messages: ConversationMessage[];
    tools: MCPToolInfo[];
    callbacks?: { onReasoningDelta?: (t: string) => void; onTextDelta?: (t: string) => void };
    thinking?: boolean;
    signal?: AbortSignal;
  }): Promise<LLMResponse> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: "system", content: params.system },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(toOpenAIMessages(params.messages) as any),
      ],
      ...(params.tools.length ? { tools: toOpenAITools(params.tools) } : {}),
      stream: true,
    };

    if (params.thinking !== undefined) {
      if (this.name === "deepseek") {
        // DeepSeek 思考模式：thinking 为顶层 body 字段（与 extra_body 等价）。
        body.thinking = { type: params.thinking ? "enabled" : "disabled" };
      } else if (params.thinking) {
        // OpenAI o 系列：用 reasoning_effort 开启推理（普通模型不支持时忽略/报错）。
        body.reasoning_effort = "medium";
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stream = (await this.client.chat.completions.create(
      body as any,
      params.signal ? { signal: params.signal } : undefined,
    )) as unknown as AsyncIterable<{
      choices?: Array<{
        finish_reason?: string | null;
        delta?: {
          content?: string | null;
          reasoning_content?: string;
          tool_calls?: Array<{
            index: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    }>;

    let text = "";
    let reasoning = "";
    let finishReason: string | null | undefined;
    const toolCalls = new Map<number, PendingToolCall>();

    for await (const chunk of stream) {
      const choice = chunk.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const delta = choice?.delta;
      if (!delta) continue;

      // DeepSeek 等 OpenAI 兼容推理模型会随流返回 reasoning_content（思考过程）。
      const reasoningDelta = (delta as unknown as { reasoning_content?: string }).reasoning_content;
      if (reasoningDelta) {
        reasoning += reasoningDelta;
        params.callbacks?.onReasoningDelta?.(reasoningDelta);
      }
      if (delta.content) {
        text += delta.content;
        params.callbacks?.onTextDelta?.(delta.content);
      }
      for (const call of delta.tool_calls ?? []) {
        const index = call.index;
        const acc = toolCalls.get(index) ?? { id: "", name: "", arguments: "" };
        if (call.id) acc.id = call.id;
        if (call.function?.name) acc.name += call.function.name;
        if (call.function?.arguments) acc.arguments += call.function.arguments;
        toolCalls.set(index, acc);
      }
    }

    if (finishReason === "length") {
      throw new Error("模型输出被长度限制截断，本轮没有完整的工具调用或答复");
    }
    if (toolCalls.size > 0) {
      const calls: ToolCall[] = [...toolCalls.values()].map((call) => ({
        id: call.id,
        name: call.name,
        arguments: parseArguments(call.arguments),
      }));
      return {
        kind: "tool_calls",
        calls,
        ...(reasoning ? { replay: { reasoningContent: reasoning } } : {}),
      };
    }
    return {
      kind: "final",
      text,
      ...(reasoning ? { replay: { reasoningContent: reasoning } } : {}),
    };
  }
}
