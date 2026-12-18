import Anthropic from "@anthropic-ai/sdk";
import type {
  ContentPart,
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

function toAnthropicContentPart(part: ContentPart): Record<string, unknown> {
  if (part.type === "text") {
    return { type: "text", text: part.text };
  }
  return {
    type: "image",
    source: { type: "base64", media_type: part.mediaType, data: part.data },
  };
}

export function toAnthropicMessages(
  messages: ConversationMessage[],
): Record<string, unknown>[] {
  return messages.map((message) => {
    if (message.role === "user") {
      return { role: "user", content: message.content };
    }
    if (message.role === "assistant") {
      if (message.replay?.anthropicContent?.length) {
        return { role: "assistant", content: message.replay.anthropicContent };
      }
      if (message.toolCalls.length === 0) {
        return { role: "assistant", content: message.content };
      }
      const blocks: Record<string, unknown>[] = [];
      if (message.content) blocks.push({ type: "text", text: message.content });
      for (const call of message.toolCalls) {
        blocks.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: call.arguments,
        });
      }
      return { role: "assistant", content: blocks };
    }
    const resultBlocks = typeof message.content === "string"
      ? [message.content]
      : message.content.map(toAnthropicContentPart);
    return {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: message.toolCallId,
          content: resultBlocks,
        },
      ],
    };
  });
}

interface ContentBlock {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  text?: string;
}

export class ClaudeProvider implements LLMProvider {
  readonly name = "claude";

  constructor(
    private readonly client: Anthropic,
    readonly model: string,
  ) {}

  async listModels(): Promise<string[]> {
    const list = await this.client.models.list();
    return list.data.map((m) => m.id);
  }

  async complete(params: {
    system: string;
    messages: ConversationMessage[];
    tools: MCPToolInfo[];
    callbacks?: { onReasoningDelta?: (t: string) => void; onTextDelta?: (t: string) => void };
    thinking?: boolean;
    signal?: AbortSignal;
  }): Promise<LLMResponse> {
    // 扩展思考需要 max_tokens 大于 thinking budget（最小 budget 1024）。
    const thinking = params.thinking
      ? { type: "enabled" as const, budget_tokens: 2048 }
      : { type: "disabled" as const };
    const stream = this.client.messages.stream({
      model: this.model,
      max_tokens: params.thinking ? 8192 : 4096,
      system: params.system,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages: toAnthropicMessages(params.messages) as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tools: params.tools.length ? toAnthropicTools(params.tools) as any : undefined,
      thinking,
    }, params.signal ? { signal: params.signal } : undefined);

    let text = "";
    stream.on("text", (delta) => {
      text += delta;
      params.callbacks?.onTextDelta?.(delta);
    });
    stream.on("thinking", (delta) => {
      params.callbacks?.onReasoningDelta?.(delta);
    });

    const finalMessage = await stream.finalMessage();
    if (finalMessage.stop_reason === "max_tokens") {
      throw new Error("模型输出被 max_tokens 截断，本轮没有完整的工具调用或答复");
    }
    const content = finalMessage.content as unknown as ContentBlock[];

    const toolUses = content.filter((block) => block.type === "tool_use");
    if (toolUses.length > 0) {
      return {
        kind: "tool_calls",
        calls: toolUses.map((block) => ({
          id: block.id ?? "",
          name: block.name ?? "",
          arguments: (block.input ?? {}) as Record<string, unknown>,
        })),
        replay: { anthropicContent: JSON.parse(JSON.stringify(content)) as unknown[] },
      };
    }

    const finalText = content
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("");
    return { kind: "final", text: finalText || text };
  }
}
