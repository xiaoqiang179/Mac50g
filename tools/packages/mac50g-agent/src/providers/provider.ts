// LLM provider 抽象：把「消息 + 工具定义」转换为工具调用或最终答复，屏蔽
// Claude/OpenAI 的协议差异。测试可注入 FakeLLMProvider。
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type LLMResponse =
  | { kind: "tool_calls"; calls: ToolCall[] }
  | { kind: "final"; text: string };

export type ConversationMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ToolCall[] }
  | { role: "tool_result"; toolCallId: string; name: string; content: string };

export interface MCPToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

// 流式回调：provider 在生成过程中逐步回调思考（reasoning/thinking）与正文文本
// 增量，让宿主能实时展示模型的思考过程与最终答复。字段可选，provider 不产出对应
// 内容时（例如非推理模型没有 reasoning）不回调。
export interface LLMStreamCallbacks {
  onReasoningDelta?: (text: string) => void;
  onTextDelta?: (text: string) => void;
}

export interface LLMProvider {
  readonly name: string;
  complete(params: {
    system: string;
    messages: ConversationMessage[];
    tools: MCPToolInfo[];
    callbacks?: LLMStreamCallbacks;
    /** 是否开启思考/推理模式（provider 各自映射到原生机制）。 */
    thinking?: boolean;
  }): Promise<LLMResponse>;
  /** 从 provider 的 /models 接口拉取可用模型 id 列表。 */
  listModels(): Promise<string[]>;
}
