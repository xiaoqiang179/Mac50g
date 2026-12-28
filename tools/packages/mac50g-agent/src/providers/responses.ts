import { z } from 'zod';
import type { ConversationMessage, LLMStreamCallbacks } from './provider.js';
import { ModelError, requireModel, type ProviderName } from './models.js';

// DeepSeek accepts plaintext reasoning items. The OpenAI serializer only
// supports encrypted ones, so restore each accepted item by its local call ID.
export function deepSeekRequest(init: RequestInit | undefined, messages: ConversationMessage[]): RequestInit {
  const request = JSON.parse(String(init?.body));
  delete request.store;
  delete request.include;
  delete request.parallel_tool_calls;
  const reasoning = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== 'assistant' || message.replay?.provider !== 'deepseek' ||
        message.replay.protocol !== 'responses' || !message.replay.reasoningContent) continue;
    const call = message.toolCalls[0];
    if (call) reasoning.set(call.id, message.replay.reasoningContent);
  }
  const input = [];
  for (const item of request.input) {
    const text = item.type === 'function_call' && reasoning.get(item.call_id);
    if (text) input.push({ type: 'reasoning', content: [{ type: 'reasoning_text', text }] });
    input.push(item);
  }
  return { ...init, body: JSON.stringify({ ...request, input }) };
}

const event = z.object({
  type: z.string(),
  delta: z.unknown().optional(),
  response: z.object({
    status: z.string().optional(), model: z.string().optional(),
    reasoning: z.object({ effort: z.string().nullish() }).nullish(),
  }).optional(),
  item: z.object({
    type: z.string(), id: z.string().optional(), call_id: z.string().optional(), name: z.string().optional(),
    status: z.string().nullish(), content: z.unknown().optional(),
  }).optional(),
});
const reasoningText = z.array(z.object({ type: z.literal('reasoning_text'), text: z.string() }));

// A parsed call can precede a failed or incomplete final frame. Only an
// explicit, normal Responses terminal event authorizes delivery to the loop.
export class ResponsesStream {
  private terminal?: 'complete' | 'failed';
  private pending = new Map<string, { callID: string; name: string }>();
  private incompleteCall = false;
  private partial = '';
  private reasoning = '';

  constructor(private name: ProviderName, private vision: boolean, private callbacks?: LLMStreamCallbacks) {}

  observe(raw: unknown) {
    const chunk = event.safeParse(raw).data;
    if (!chunk || this.terminal) throw new ModelError('model_request_failed');
    if (chunk.item?.type === 'function_call') {
      // A second unfinished call must not turn a parallel proposal into a single authorized call.
      const { id, call_id: callID, name, status } = chunk.item;
      if (!id || !callID || !name) throw new ModelError('model_request_failed');
      if (chunk.type === 'response.output_item.added') {
        if (this.pending.has(id)) throw new ModelError('model_request_failed');
        this.pending.set(id, { callID, name });
      }
      if (chunk.type === 'response.output_item.done') {
        const start = this.pending.get(id);
        if (start?.callID !== callID || start.name !== name || status !== 'completed') this.incompleteCall = true;
        this.pending.delete(id);
      }
    }
    if (chunk.type === 'response.completed' || chunk.type === 'response.incomplete' || chunk.type === 'response.failed') {
      // Absent metadata is common. An explicit downgrade must never authorize a tool.
      if (chunk.response?.reasoning?.effort === 'none') throw new ModelError('unsupported_reasoning_model');
      if (chunk.response?.model) requireModel(this.name, chunk.response.model, this.vision, 'responses');
      this.terminal = chunk.type === 'response.completed' && chunk.response?.status === 'completed'
        ? 'complete' : 'failed';
    }
    if (this.name !== 'deepseek') return;
    if (chunk.type === 'response.reasoning_text.delta' && typeof chunk.delta === 'string') {
      this.partial += chunk.delta;
      this.callbacks?.onReasoningDelta?.(chunk.delta);
    }
    if (chunk.type === 'response.output_item.done' && chunk.item?.type === 'reasoning') {
      const parts = reasoningText.safeParse(chunk.item.content).data;
      this.reasoning += parts?.map(part => part.text).join('') || this.partial;
      this.partial = '';
    }
  }

  finish() {
    if (this.terminal !== 'complete' || this.pending.size || this.incompleteCall) {
      throw new ModelError('model_request_failed');
    }
    return this.reasoning + this.partial;
  }
}
