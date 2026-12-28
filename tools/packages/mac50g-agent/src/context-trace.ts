import type { ConversationLog } from './conversation-log.js';
import type { ConversationMessage, LLMProvider, LLMStreamCallbacks } from './providers/provider.js';
import { isPrivateBlock, isPrivateField, reasoningSettings } from './trace-log.js';

type Request = Parameters<LLMProvider['complete']>[0];
type Step = { phase: string; iteration?: number; recovery?: boolean };

// Inspect only the model JSON passed to fetch. Skip credentials, proxy URLs, and streams. Never infer
// fields from SDK inputs.
const fields = ['model', 'system', 'messages', 'tools', 'tool_choice', 'stream', 'stream_options',
  'max_tokens', 'max_completion_tokens', 'thinking', 'reasoning_effort', 'parallel_tool_calls',
  'input', 'instructions', 'max_output_tokens', 'store'];

function outbound(body: unknown): Record<string, unknown> {
  if (typeof body !== 'string') return { issue: 'body_unavailable' };
  try {
    const request = JSON.parse(body, (key, value) => {
      // Reasoning settings belong to the request. Show only the positions of
      // protocol-only signatures and reasoning text.
      if (key === 'reasoning') return reasoningSettings(value);
      if (isPrivateField(key, value)) return undefined;
      if (isPrivateBlock(value?.type)) return { type: value.type, omitted: true };
      return value;
    });
    const responses = Array.isArray(request?.input) || typeof request?.input === 'string';
    if (responses || Array.isArray(request?.messages)) {
      const result = Object.fromEntries(fields.filter(key => key in request).map(key => [key, request[key]]));
      if (responses && request.reasoning) result.reasoning = request.reasoning;
      return result;
    }
  } catch { /* A trace failure must never cause a retry. */ }
  return { issue: 'invalid_body' };
}

// Replay belongs only to the provider. Remove it before handing data to any observer, even in memory.
export function traceMessages(messages: ConversationMessage[], includeManual: boolean) {
  return messages.map(message => {
    if (message.role === 'assistant') {
      const { role, content, toolCalls } = message;
      return { role, content, toolCalls };
    }
    return !includeManual && message.role === 'tool_result' && message.name === 'search_manual'
      ? { ...message, content: '[manual]' } : message;
  });
}

export function traceModel(log: ConversationLog | undefined, step: Step,
  request: Request, userIndex: number): LLMStreamCallbacks['onOutbound'] {
  if (!log?.trace) return;
  const { system, tools } = request;
  const messages = traceMessages(request.messages, true);
  try {
    // Trace a copy so logger failures cannot alter or block the original request.
    log.write('model_context', structuredClone({ ...step, system, tools, messages, userIndex }));
  } catch { /* Outbound tracing can still capture allowlisted fields. */ }
  let attempt = 0;
  return body => log.write('model_outbound', { ...step, attempt: ++attempt, ...outbound(body) });
}
