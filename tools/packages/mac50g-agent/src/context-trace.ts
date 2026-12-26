import type { ConversationLog } from './conversation-log.js';
import type { LLMProvider, LLMStreamCallbacks } from './providers/provider.js';

type Request = Parameters<LLMProvider['complete']>[0];
type Step = { phase: string; iteration?: number; recovery?: boolean };

// Inspect only the model JSON passed to fetch. Skip credentials, proxy URLs, and streams. Never infer
// fields from SDK inputs.
const fields = ['model', 'system', 'messages', 'tools', 'tool_choice', 'stream', 'stream_options',
  'max_tokens', 'max_completion_tokens', 'thinking', 'reasoning_effort', 'parallel_tool_calls'];

function outbound(body: unknown): Record<string, unknown> {
  if (typeof body !== 'string') return { issue: 'body_unavailable' };
  try {
    const request = JSON.parse(body, (key, value) => {
      // Reasoning settings belong to the request. Show only the positions of
      // protocol-only signatures and reasoning text.
      if (key === 'reasoning_content' || key === 'signature') return undefined;
      if (value?.type === 'thinking' || value?.type === 'redacted_thinking' || value?.type === 'reasoning') {
        return { type: value.type, omitted: true };
      }
      return value;
    });
    if (Array.isArray(request?.messages)) {
      return Object.fromEntries(fields.filter(key => key in request).map(key => [key, request[key]]));
    }
  } catch { /* A trace failure must never cause a retry. */ }
  return { issue: 'invalid_body' };
}

export function traceModel(log: ConversationLog | undefined, step: Step,
  request: Request, userIndex: number): LLMStreamCallbacks['onOutbound'] {
  if (!log?.trace) return;
  const { system, tools } = request;
  const messages = request.messages.map(message => message.role === 'assistant'
    ? { role: message.role, content: message.content, toolCalls: message.toolCalls } : message);
  try {
    // Trace a copy so logger failures cannot alter or block the original request.
    log.write('model_context', structuredClone({ ...step, system, tools, messages, userIndex }));
  } catch { /* Outbound tracing can still capture allowlisted fields. */ }
  let attempt = 0;
  return body => log.write('model_outbound', { ...step, attempt: ++attempt, ...outbound(body) });
}
