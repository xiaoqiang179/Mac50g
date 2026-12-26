import type { AgentEvent } from '../events.js';
import type { ContentPart, ConversationMessage } from '../providers/provider.js';
import { sequenceInputSchema, sequenceTool } from './input.js';
import { sequenceRecordSchema, sequenceReplySchema } from './result.js';

// Share the validated result with the model and page. Keep the LCD as a
// model attachment, outside JSON and web events.
export function sequenceDelivery(id: string, input: unknown, reply: unknown, wake?: 'sent' | 'unknown') {
  const parsed = sequenceInputSchema.safeParse(input);
  const { result, lcd } = parsed.success
    ? sequenceRecordSchema.parse({ input: parsed.data, reply }).reply
    : sequenceReplySchema.parse(reply);
  // Rejected input can contain extra fields such as lock tokens. Keep raw arguments off the page.
  if (!parsed.success && result.status !== 'rejected') throw Error('无效请求只能对应预检拒绝');
  if (wake && result.status === 'rejected') result.error.wake = wake;
  const name = sequenceTool.name;
  const content: ContentPart[] = [{ type: 'text', text: JSON.stringify(result) }];
  if (lcd) content.push(lcd);
  return {
    message: { role: 'tool_result', name, toolCallId: id, content } satisfies ConversationMessage,
    event: {
      type: 'tool_result', name, id, args: parsed.data ?? {}, result,
      ...(result.status === 'completed' ? {} : { error: result.error.message }),
    } satisfies AgentEvent,
  };
}
