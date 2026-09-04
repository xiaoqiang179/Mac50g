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

// LLM 工具循环 + 读回验证回环：启动即取工具表与键名注入系统提示，逐轮执行
// 模型产出的工具调用，读回屏幕/栈结果，最终返回答案与可验证证据。可选 onEvent
// 回调把进度（状态、工具调用、读回、答案与证据）逐步发布给 CLI 或网页 SSE 前端。
export async function runAgent(params: AgentParams): Promise<AgentResult> {
  const onEvent = params.onEvent;
  const options: Required<AgentOptions> = {
    maxIterations: params.options?.maxIterations ?? 12,
    settleMs: params.options?.settleMs ?? 400,
  };

  onEvent?.({ type: 'status', message: '正在连接计算器控制接口…' });
  const tools: MCPToolInfo[] = await params.mcp.listTools();
  const capabilities = await params.mcp.callTool('get_capabilities', {});
  const system = buildSystemPrompt(capabilities, tools);

  const messages: ConversationMessage[] = [
    { role: 'user', content: params.intent },
  ];
  const keys: string[] = [];
  let toolCallCount = 0;

  for (let iteration = 0; iteration < options.maxIterations; iteration++) {
    onEvent?.({ type: 'status', message: '正在规划按键序列…' });
    const response = await params.provider.complete({ system, messages, tools });
    if (response.kind === 'final') {
      onEvent?.({ type: 'status', message: '正在读回屏幕与栈…' });
      const evidence = await readBack(params.mcp, options.settleMs, onEvent);
      onEvent?.({ type: 'answer', text: response.text });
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
      const result = await params.mcp.callTool(call.name, call.arguments);
      onEvent?.({ type: 'tool_result', id: call.id, name: call.name, args: call.arguments, result });
      messages.push({
        role: 'tool_result',
        toolCallId: call.id,
        name: call.name,
        content: stringify(result),
      });
      if (call.name === 'press_keys') {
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
