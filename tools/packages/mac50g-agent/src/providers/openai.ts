import OpenAI from "openai";
import type {
  ConversationMessage,
  LLMProvider,
  LLMResponse,
  MCPToolInfo,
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
  }): Promise<LLMResponse> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        { role: "system", content: params.system },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(toOpenAIMessages(params.messages) as any),
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tools: toOpenAITools(params.tools) as any,
    });

    const message = response.choices[0]?.message;
    const toolCalls = message?.tool_calls;
    if (toolCalls && toolCalls.length > 0) {
      return {
        kind: "tool_calls",
        calls: toolCalls.map((call) => {
          const fn = (call as {
            function?: { name?: string; arguments?: string };
          }).function;
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(fn?.arguments || "{}") as Record<string, unknown>;
          } catch {
            // 参数解析失败时按空参数处理，交由宿主校验。
          }
          return { id: call.id, name: fn?.name ?? "", arguments: args };
        }),
      };
    }
    return { kind: "final", text: message?.content ?? "" };
  }
}
