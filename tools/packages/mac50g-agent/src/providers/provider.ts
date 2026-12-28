// Map messages and tool definitions to calls or final answers behind a common
// Claude/OpenAI interface. Tests can inject FakeLLMProvider.
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/** Provider fields to replay verbatim on the next turn. Keep UI deltas separate. */
export interface AssistantReplay {
  provider?: import('./models.js').ProviderName;
  protocol?: import('./endpoints.js').Protocol;
  assistant?: import("ai").AssistantModelMessage;
  reasoningContent?: string;
}

export interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  /**
   * Output excluding reasoning, including tool arguments. Leave unknown if the provider omits the
   * breakdown.
   */
  textTokens?: number;
  cachedInputTokens?: number;
}

export type LLMResponse = { usage?: ModelUsage } & (
  | { kind: "tool_calls"; calls: ToolCall[]; replay?: AssistantReplay }
  | { kind: "final"; text: string; replay?: AssistantReplay });

// Preserve the order of manual text, figures, receipts, and LCD. Send
// each image as Base64 without a data: prefix.
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: string };

export type ConversationMessage =
  | { role: "user"; content: string | ContentPart[] }
  | { role: "assistant"; content: string; toolCalls: ToolCall[]; replay?: AssistantReplay }
  | {
      role: "tool_result";
      toolCallId: string;
      name: string;
      content: string | ContentPart[];
    };

export interface MCPToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

// Providers can stream incremental reasoning (reasoning/thinking) and answer
// text to the host for live display. Each callback is optional and fires
// only for content the provider emits.
export interface LLMStreamCallbacks {
  /** Only the local observer for this call sees the model body. Exclude endpoints and HTTP headers. */
  onOutbound?: (body: unknown) => void;
  onReasoningDelta?: (text: string) => void;
  onTextDelta?: (text: string) => void;
  /** Record the final frame immediately. Truncation checks and tool parsing may still fail. */
  onModelFinish?: (truncated: boolean, usage?: ModelUsage) => void;
  /** Fires per provider transport retry within one complete call, independently of model corrections. */
  onTransportRetry?: () => void;
}

export interface LLMProvider {
  readonly name: string;
  readonly protocol?: import('./endpoints.js').Protocol;
  discoverModels?(signal?: AbortSignal): Promise<import('./models.js').ModelCatalog>;
  /** Actual model name for the conversation trace. */
  readonly model?: string;
  complete(params: {
    system: string;
    messages: ConversationMessage[];
    tools: MCPToolInfo[];
    callbacks?: LLMStreamCallbacks;
    /** Abort this model call on stop, disconnect, or timeout. */
    signal?: AbortSignal;
  }): Promise<LLMResponse>;
  /** Fetch available model IDs from the provider's /models endpoint. */
  listModels(): Promise<string[]>;
}
