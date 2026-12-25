import type { ConversationLog } from './conversation-log.js';
import type { LLMProvider, LLMStreamCallbacks } from './providers/provider.js';

type Request = Parameters<LLMProvider['complete']>[0];
type Step = { phase: string; iteration?: number; recovery?: boolean };

// 只投影实际交给 fetch 的模型 JSON。凭据头、代理地址、流式请求体都不读，不能用 SDK 入参补猜。
const fields = ['model', 'system', 'messages', 'tools', 'tool_choice', 'stream', 'stream_options',
  'max_tokens', 'max_completion_tokens', 'thinking', 'reasoning_effort', 'parallel_tool_calls'];

function outbound(body: unknown): Record<string, unknown> {
  if (typeof body !== 'string') return { issue: 'body_unavailable' };
  try {
    const request = JSON.parse(body, (key, value) => {
      // 思考开关属于请求设置。回放签名和推理正文只在协议中传递，调试视图仅标注其位置。
      if (key === 'reasoning_content' || key === 'signature') return undefined;
      if (value?.type === 'thinking' || value?.type === 'redacted_thinking' || value?.type === 'reasoning') {
        return { type: value.type, omitted: true };
      }
      return value;
    });
    if (Array.isArray(request?.messages)) {
      return Object.fromEntries(fields.filter(key => key in request).map(key => [key, request[key]]));
    }
  } catch { /* 观察失败不能促使模型重发。 */ }
  return { issue: 'invalid_body' };
}

export function traceModel(log: ConversationLog | undefined, step: Step,
  request: Request, userIndex: number): LLMStreamCallbacks['onOutbound'] {
  if (!log?.trace) return;
  const { system, tools } = request;
  const messages = request.messages.map(message => message.role === 'assistant'
    ? { role: message.role, content: message.content, toolCalls: message.toolCalls } : message);
  try {
    // 调试观察者只能读副本。即使记录失败，也照常发出原请求。
    log.write('model_context', structuredClone({ ...step, system, tools, messages, userIndex }));
  } catch { /* 仍可在实际出站时单独取得白名单字段。 */ }
  let attempt = 0;
  return body => log.write('model_outbound', { ...step, attempt: ++attempt, ...outbound(body) });
}
