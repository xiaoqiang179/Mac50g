import { ModelError } from './providers/models.js';
import { traceModel } from './context-trace.js';
import type { AgentEvent } from './events.js';
import { errorRecord, type ConversationLog } from './conversation-log.js';
import type { LLMProvider, ModelUsage } from './providers/provider.js';

interface Observers {
  log?: ConversationLog;
  onEvent?: (event: AgentEvent) => void;
}

type ModelRequest = Omit<Parameters<LLMProvider['complete']>[0], 'callbacks'>;

export interface ModelMetrics {
  responded: boolean;
  truncated: boolean;
  recovery: boolean;
  transportRetries: number;
  usage?: ModelUsage;
}

// Keep unverified model fragments in this turn's tool loop. Never stream them as a final answer.
export async function requestModel(
  { provider, log }: { provider: LLMProvider; log?: ConversationLog },
  step: { phase: 'agent'; iteration: number; recovery?: boolean },
  { userIndex = 0, ...request }: ModelRequest & { userIndex?: number },
) {
  // Non-trace observers get the call linkage without the retrieved pages or figures.
  // Snapshot the array before appending further tool exchanges to the live loop.
  request.messages = request.messages.slice();
  const messages = log?.trace ? request.messages : request.messages.map(m =>
    m.role === 'tool_result' && m.name === 'search_manual' ? { ...m, content: '[manual]' } : m);
  log?.write('model_request', { ...step, messages, thinking: true });
  const startedAt = Date.now();
  // Account for each request once on response or error. Track stream loss,
  // truncation, and tool parsing failures separately.
  const modelMetrics: ModelMetrics = {
    responded: false, truncated: false, recovery: !!step.recovery, transportRetries: 0,
  };
  let streamedText = '';
  try {
    const response = await provider.complete({
      ...request,
      callbacks: {
        onOutbound: traceModel(log, step, request, userIndex),
        onModelFinish(truncated, usage) {
          modelMetrics.responded = true;
          modelMetrics.truncated = truncated;
          if (usage) modelMetrics.usage = usage;
        },
        onTransportRetry() { modelMetrics.transportRetries++; },
        onTextDelta(text) {
          streamedText += text;
        },
      },
    });
    // Block reported truncation even when the adapter returned parseable tool arguments.
    if (modelMetrics.truncated) throw new ModelError('model_truncated');
    // Scripted and non-streaming providers expose only the return value of complete.
    if (!modelMetrics.responded) {
      modelMetrics.responded = true;
      if (response.usage) modelMetrics.usage = response.usage;
    }
    log?.write('model_response', {
      ...step, response, modelMetrics, durationMs: Date.now() - startedAt,
      ...(streamedText ? { streamedText } : {}),
    });
    return { response, streamedText };
  } catch (cause) {
    // The provider checks its budget under the ledger lock. Log a refusal without counting a model request.
    const blocked = cause instanceof Error && 'reason' in cause && cause.reason === 'budget';
    log?.write('model_error', { ...step, error: errorRecord(cause), modelMetrics, durationMs: Date.now() - startedAt,
      ...(blocked ? { blocked: 'budget' } : {}) });
    throw cause;
  }
}

// Use the same tool ID in the UI and trace. The caller decides whether to retry, ignore, or abort.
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
