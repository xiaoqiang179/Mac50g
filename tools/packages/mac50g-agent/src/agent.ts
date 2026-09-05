import type { MCPToolHandle } from './mcp-client.js'
import type { AgentEvent } from './events.js'
import type {
  ConversationMessage,
  LLMProvider,
  MCPToolInfo,
} from './providers/provider.js'
import { buildSystemPrompt } from './system-prompt.js'
import { extractKeys, readBack } from './verify.js'

export interface AgentOptions {
  maxIterations?: number;
  settleMs?: number;
  /** 是否开启思考/推理模式。 */
  thinking?: boolean;
}

export interface AgentResult {
  answer: string;
  keys: string[];
  displayText?: string;
  stack?: { objectType?: string; text?: string };
  verified: boolean;
  toolCallCount: number;
}

export interface AgentParams {
  provider: LLMProvider;
  mcp: MCPToolHandle;
  intent: string;
  options?: AgentOptions;
  onEvent?: (event: AgentEvent) => void;
}

// 文本模型无法理解截图，`read_display`（返回 pixels/png）只对多模态模型有意义；
// 面向 LLM 的工具面只保留 `read_display_text`（确定性字形读屏），从源头避免模型
// 调用截图工具后拿到无法使用的 base64 图。
const EXCLUDED_LLM_TOOLS = new Set<string>(['read_display']);

// LLM 工具循环 + 读回验证回环：启动即取工具表与键名注入系统提示，逐轮执行
// 模型产出的工具调用，读回屏幕/栈结果，最终返回答案与可验证证据。可选 onEvent
// 回调把进度（状态、工具调用、思考增量、答复增量、读回证据）逐步发布给网页 SSE
// 前端，实现实时思考过程与答复的流式展示。
export async function runAgent(params: AgentParams): Promise<AgentResult> {
  const onEvent = params.onEvent;
  const options: Required<AgentOptions> = {
    maxIterations: params.options?.maxIterations ?? 100,
    settleMs: params.options?.settleMs ?? 400,
    thinking: params.options?.thinking ?? false,
  };

  onEvent?.({ type: 'status', message: '正在连接计算器控制接口…' });
  const tools: MCPToolInfo[] = await params.mcp.listTools();
  const llmTools = tools.filter((tool) => !EXCLUDED_LLM_TOOLS.has(tool.name));
  const capabilities = await params.mcp.callTool('get_capabilities', {});
  const system = buildSystemPrompt(capabilities, llmTools);

  const messages: ConversationMessage[] = [
    { role: 'user', content: params.intent },
  ];
  const keys: string[] = [];
  let toolCallCount = 0;

  for (let iteration = 0; iteration < options.maxIterations; iteration++) {
    onEvent?.({ type: 'status', message: '正在思考…' });
    const response = await params.provider.complete({
      system,
      messages,
      tools: llmTools,
      thinking: options.thinking,
      callbacks: {
        onReasoningDelta: (text) => onEvent?.({ type: 'reasoning_delta', text }),
        onTextDelta: (text) => onEvent?.({ type: 'answer_delta', text }),
      },
    });

    if (response.kind === 'final') {
      onEvent?.({ type: 'status', message: '正在读回屏幕与栈…' });
      const evidence = await readBack(params.mcp, options.settleMs, onEvent);
      onEvent?.({
        type: 'evidence',
        displayText: evidence.displayText,
        stack: evidence.stack,
        verified: evidence.verified,
      });
      return {
        answer: response.text,
        keys,
        displayText: evidence.displayText,
        stack: evidence.stack,
        verified: evidence.verified,
        toolCallCount,
      };
    }

    messages.push({ role: 'assistant', content: '', toolCalls: response.calls });
    for (const call of response.calls) {
      toolCallCount += 1;
      onEvent?.({ type: 'tool_start', id: call.id, name: call.name, args: call.arguments });
      // 单次工具调用失败不应中断整轮：把错误作为 tool_result 回喂给模型，让它
      // 在下一轮据错误纠正参数（例如模型给 read_display_text 误传了 level）。
      let result: unknown;
      let error: string | undefined;
      try {
        result = await params.mcp.callTool(call.name, call.arguments);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      onEvent?.({ type: 'tool_result', id: call.id, name: call.name, args: call.arguments, result, error });
      messages.push({
        role: 'tool_result',
        toolCallId: call.id,
        name: call.name,
        content: error ? `工具调用失败：${error}` : stringify(result),
      });
      if (call.name === 'press_keys' && !error) {
        keys.push(...extractKeys(call.arguments));
      }
    }
  }

  throw new Error(`超过最大迭代次数（${options.maxIterations}）`);
}

function stringify(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return JSON.stringify(value);
}
