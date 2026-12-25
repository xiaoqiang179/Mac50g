import type { AgentEvent } from '../events.js';
import type { ContentPart, ConversationMessage } from '../providers/provider.js';
import { sequenceInputSchema, sequenceTool } from './input.js';
import { sequenceRecordSchema, sequenceReplySchema } from './result.js';

// 模型和网页接收同一份校验后的结果。LCD 只作为模型消息附件传递，不进入结果 JSON 或事件。
export function sequenceDelivery(id: string, input: unknown, reply: unknown, wake?: 'sent' | 'unknown') {
  const parsed = sequenceInputSchema.safeParse(input);
  const { result, lcd } = parsed.success
    ? sequenceRecordSchema.parse({ input: parsed.data, reply }).reply
    : sequenceReplySchema.parse(reply);
  // 被拒的非法原文可能含锁令牌等额外字段，不能原样转发给界面。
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
