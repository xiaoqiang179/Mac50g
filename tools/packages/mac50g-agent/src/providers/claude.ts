import Anthropic from "@anthropic-ai/sdk";
import type {
  ConversationMessage,
  LLMProvider,
  LLMResponse,
  MCPToolInfo,
} from "./provider.js";

export function toAnthropicTools(tools: MCPToolInfo[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    input_schema: tool.inputSchema ?? { type: "object", properties: {} },
  }));
}

function toAnthropicMessages(
  messages: ConversationMessage[],
): Record<string, unknown>[] {
  return messages.map((message) => {
    if (message.role === "user") {
      return { role: "user", content: message.content };
    }
    if (message.role === "assistant") {
      return {
        role: "assistant",
        content: message.toolCalls.map((call) => ({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: call.arguments,
        })),
      };
    }
    return {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: message.toolCallId,
          content: message.content,
        },
      ],
    };
  });
}

export class ClaudeProvider implements LLMProvider {
  readonly name = "claude";

  constructor(
    private readonly client: Anthropic,
    private readonly model: string,
  ) {}

  async complete(params: {
    system: string;
    messages: ConversationMessage[];
    tools: MCPToolInfo[];
  }): Promise<LLMResponse> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system: params.system,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages: toAnthropicMessages(params.messages) as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tools: toAnthropicTools(params.tools) as any,
    });

    const content = response.content as Array<{
      type: string;
      id?: string;
      name?: string;
      input?: unknown;
      text?: string;
    }>;
    const toolUses = content.filter((block) => block.type === "tool_use");
    if (toolUses.length > 0) {
      return {
        kind: "tool_calls",
        calls: toolUses.map((block) => ({
          id: block.id ?? "",
          name: block.name ?? "",
          arguments: (block.input ?? {}) as Record<string, unknown>,
        })),
      };
    }

    const text = content
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("");
    return { kind: "final", text };
  }
}
