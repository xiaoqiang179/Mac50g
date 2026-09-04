import OpenAI from "openai";
import type {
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

function toOpenAIMessages(
  messages: ConversationMessage[],
): Record<string, unknown>[] {
  return messages.map((message) => {
    if (message.role === "user") {
      return { role: "user", content: message.content };
    }
    if (message.role === "assistant") {
      return {
        role: "assistant",
        content: null,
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
      content: message.content,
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
    private readonly model: string,
    readonly name: string = "openai",
  ) {}

  async complete(params: {
    system: string;
    messages: ConversationMessage[];
    tools: MCPToolInfo[];
    callbacks?: { onReasoningDelta?: (t: string) => void; onTextDelta?: (t: string) => void };
  }): Promise<LLMResponse> {
    const stream = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        { role: "system", content: params.system },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(toOpenAIMessages(params.messages) as any),
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tools: toOpenAITools(params.tools) as any,
      stream: true,
    });

    let text = "";
    const toolCalls = new Map<number, PendingToolCall>();

    for await (const chunk of stream) {
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;

      // DeepSeek 等 OpenAI 兼容推理模型会随流返回 reasoning_content（思考过程）。
      const reasoning = (delta as unknown as { reasoning_content?: string }).reasoning_content;
      if (reasoning) {
        params.callbacks?.onReasoningDelta?.(reasoning);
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

    if (toolCalls.size > 0) {
      const calls: ToolCall[] = [...toolCalls.values()].map((call) => ({
        id: call.id,
        name: call.name,
        arguments: parseArguments(call.arguments),
      }));
      return { kind: "tool_calls", calls };
    }
    return { kind: "final", text };
  }
}
