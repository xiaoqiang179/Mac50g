import type { AgentEvent } from '../events.js';
import type { Language } from '../language.js';
import type { ContentPart, ConversationMessage } from '../providers/provider.js';
import { errorTextFor } from './diagnostic.js';
import { sequenceInputSchema, sequenceTool } from './input.js';
import { sequenceRecordSchema, sequenceReplySchema } from './result.js';

// Share the validated result with the model and page. Keep the LCD as a
// model attachment, outside JSON and web events.
export function sequenceDelivery(id: string, input: unknown, reply: unknown,
    wake?: 'sent' | 'unknown', language?: Language) {
  const parsed = sequenceInputSchema.safeParse(input);
  const { result, lcd, diagnostic } = parsed.success
    ? sequenceRecordSchema.parse({ input: parsed.data, reply }).reply
    : sequenceReplySchema.parse(reply);
  // Rejected input can contain extra fields such as lock tokens. Keep raw arguments off the page.
  if (!parsed.success && result.status !== 'rejected') throw Error('Invalid input can only produce a preflight rejection');
  if (wake && result.status === 'rejected') result.error.wake = wake;
  // Localize the validated copy only. Keep the bilingual pair outside the
  // tool payload so a UI language change never rewrites a model exchange.
  const errorText = errorTextFor(diagnostic);
  if (errorText && result.status !== 'completed') {
    result.error.message = errorText[language === 'en' ? 'en' : 'zh-Hans'];
  }
  const name = sequenceTool.name;
  const content: ContentPart[] = [{ type: 'text', text: JSON.stringify(result) }];
  if (lcd) content.push(lcd);
  return {
    message: { role: 'tool_result', name, toolCallId: id, content } satisfies ConversationMessage,
    event: {
      type: 'tool_result', name, id, args: parsed.data ?? {}, result, ...(errorText && { errorText }),
      ...(result.status === 'completed' ? {} : { error: result.error.message }),
    } satisfies AgentEvent,
  };
}
