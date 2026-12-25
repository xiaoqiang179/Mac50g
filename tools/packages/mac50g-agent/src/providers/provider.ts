// LLM provider 抽象：把「消息 + 工具定义」转换为工具调用或最终答复，屏蔽
// Claude/OpenAI 的协议差异。测试可注入 FakeLLMProvider。
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/** 下一轮必须原样带回的供应商字段。界面展示用的增量不放这里。 */
export interface AssistantReplay {
  assistant?: import("ai").AssistantModelMessage;
  reasoningContent?: string;
}

export interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  /** 非推理输出，含工具参数。供应商未报分项时保持未知。 */
  textTokens?: number;
  cachedInputTokens?: number;
}

export type LLMResponse = { usage?: ModelUsage } & (
  | { kind: "tool_calls"; calls: ToolCall[]; replay?: AssistantReplay }
  | { kind: "final"; text: string; replay?: AssistantReplay });

// 首轮手册原文和配图、工具回执和 LCD 都保留顺序。图片为独立的 base64 数据，不含 data: 前缀。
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

// 流式回调：provider 在生成过程中逐步回调思考（reasoning/thinking）与正文文本
// 增量，让宿主能实时展示模型的思考过程与最终答复。字段可选，provider 不产出对应
// 内容时（例如非推理模型没有 reasoning）不回调。
export interface LLMStreamCallbacks {
  /** 仅当前调用的本地观察者可见模型请求体，不传接口地址和 HTTP 头。 */
  onOutbound?: (body: unknown) => void;
  onReasoningDelta?: (text: string) => void;
  onTextDelta?: (text: string) => void;
  /** 收到终帧就记录，后续截断检查或工具解析仍可能失败。 */
  onModelFinish?: (truncated: boolean, usage?: ModelUsage) => void;
  /** 同一次 complete 内供应商真正重发一次时调用，独立于模型修正答复。 */
  onTransportRetry?: () => void;
}

export interface LLMProvider {
  readonly name: string;
  /** 实际使用的模型名，可写入对话记录便于复盘。 */
  readonly model?: string;
  complete(params: {
    system: string;
    messages: ConversationMessage[];
    tools: MCPToolInfo[];
    callbacks?: LLMStreamCallbacks;
    /** 停止、断开或超时时中止这一次模型调用。 */
    signal?: AbortSignal;
  }): Promise<LLMResponse>;
  /** 从 provider 的 /models 接口拉取可用模型 id 列表。 */
  listModels(): Promise<string[]>;
}
