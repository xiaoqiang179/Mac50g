import { readInterpretation } from './planning/intent.js';
import type { AgentEvent } from './events.js';
import { errorRecord, type ConversationLog } from './conversation-log.js';
import type { LLMProvider, ModelUsage } from './providers/provider.js';

interface Observers {
  log?: ConversationLog;
  onEvent?: (event: AgentEvent) => void;
}

type ModelRequest = Omit<Parameters<LLMProvider['complete']>[0], 'callbacks'>;
type Phase = { phase: 'route'; original: string } | { phase: 'manual' | 'plan' | 'resolve' }
  | { phase: 'agent'; iteration: number; recovery?: boolean };

export interface ModelMetrics {
  responded: boolean;
  truncated: boolean;
  recovery: boolean;
  transportRetries: number;
  usage?: ModelUsage;
}

// 任务理解和写入前的参数提案不向用户流式展示。
export async function requestModel(
  { provider, log, onEvent }: Observers & { provider: LLMProvider },
  step: Phase, request: ModelRequest,
) {
  const { messages } = request;
  // 执行阶段的提示和工具已经在 agent_setup 中记录，避免按轮重复写入。
  const setup = step.phase === 'agent' ? {} : { system: request.system, tools: request.tools };
  log?.write('model_request', { ...step, ...setup, messages, thinking: true });
  const startedAt = Date.now();
  const internal = step.phase !== 'agent' && step.phase !== 'manual';
  const emit = internal ? undefined : onEvent;
  // 每次模型请求仅在 response 或 error 结算一次。流中断、终帧截断和工具解析失败需分开计数。
  const modelMetrics: ModelMetrics = {
    responded: false, truncated: false, recovery: step.phase === 'agent' && !!step.recovery, transportRetries: 0,
  };
  let reasoning = '';
  let streamedText = '';
  try {
    const response = await provider.complete({
      ...request,
      callbacks: {
        onModelFinish(truncated, usage) {
          modelMetrics.responded = true;
          modelMetrics.truncated = truncated;
          if (usage) modelMetrics.usage = usage;
        },
        onTransportRetry() { modelMetrics.transportRetries++; },
        onReasoningDelta(text) {
          reasoning += text;
          emit?.({ type: 'reasoning_delta', text });
        },
        onTextDelta(text) {
          streamedText += text;
          emit?.({ type: 'answer_delta', text });
        },
      },
    });
    // 脚本和不支持流式回调的供应商只有 complete 的返回值。
    if (!modelMetrics.responded) {
      modelMetrics.responded = true;
      if (response.usage) modelMetrics.usage = response.usage;
    }
    const understanding = step.phase === 'route' ? readInterpretation(response, step.original) : undefined;
    const decision = understanding?.route;
    log?.write('model_response', {
      ...step, response, decision, modelMetrics, durationMs: Date.now() - startedAt,
      ...(reasoning ? { reasoning } : {}),
      ...(streamedText && !internal ? { streamedText } : {}),
    });
    return { response, streamedText, understanding };
  } catch (cause) {
    // 预算检查在供应商的账本锁内进行。拒发也要记原因，但不能算成已发送的模型调用。
    const blocked = cause instanceof Error && 'reason' in cause && cause.reason === 'budget';
    log?.write('model_error', { ...step, error: errorRecord(cause), modelMetrics, durationMs: Date.now() - startedAt,
      ...(blocked ? { blocked: 'budget' } : {}) });
    throw cause;
  }
}

// 相同的工具编号贯穿界面和日志。是否允许重试、忽略或中止由调用点决定。
export async function observeTool<T>(
  { log, onEvent }: Observers,
  step: { phase: 'manual' | 'agent'; iteration?: number },
  tool: { id: string; name: string; args: Record<string, unknown> },
  run: () => Promise<T>,
): Promise<T> {
  onEvent?.({ type: 'tool_start', ...tool });
  log?.write('tool_start', { ...step, ...tool });
  const startedAt = Date.now();
  function finish(outcome: { result: T } | { error: string }) {
    log?.write('tool_result', { ...step, ...tool, ...outcome, durationMs: Date.now() - startedAt });
    onEvent?.({ type: 'tool_result', ...tool, ...outcome });
  }
  let result: T;
  try {
    result = await run();
  } catch (cause) {
    finish({ error: cause instanceof Error ? cause.message : String(cause) });
    throw cause;
  }
  finish({ result });
  return result;
}
