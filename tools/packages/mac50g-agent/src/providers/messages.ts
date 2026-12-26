import type { AssistantModelMessage, ModelMessage, UserModelMessage } from 'ai';
import type { ProviderName } from './factory.js';
import type { ConversationMessage } from './provider.js';

function userMessage({ content }: Extract<ConversationMessage, { role: 'user' }>): UserModelMessage {
  if (typeof content === 'string') return { role: 'user', content };
  return { role: 'user', content: content.map(part => part.type === 'text' ? part
    : { type: 'image', image: part.data, mediaType: part.mediaType }) };
}

function assistantMessage(name: ProviderName, message: Extract<ConversationMessage, { role: 'assistant' }>): AssistantModelMessage {
  // Reasoning fields are provider-specific. Never replay them as an
  // ordinary answer to a different provider.
  if (name === 'claude' && message.replay?.assistant) return message.replay.assistant;
  const reasoning = name === 'deepseek' && message.replay?.reasoningContent;
  return {
    role: 'assistant',
    content: [
      ...(reasoning ? [{ type: 'reasoning' as const, text: reasoning }] : []),
      ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
      ...message.toolCalls.map(call => ({
        type: 'tool-call' as const, toolCallId: call.id, toolName: call.name, input: call.arguments,
      })),
    ],
  };
}

export function modelMessages(history: ConversationMessage[], name: ProviderName): ModelMessage[] {
  const messages: ModelMessage[] = [];
  // Chat Completions tool content is text. Pair all results for this turn before appending the screenshots.
  const screenshots: UserModelMessage[] = [];
  for (const item of history) {
    if (item.role !== 'tool_result') {
      messages.push(...screenshots.splice(0), item.role === 'user' ? userMessage(item) : assistantMessage(name, item));
      continue;
    }
    const { content, name: toolName, toolCallId } = item;
    const result = { type: 'tool-result' as const, toolName, toolCallId };
    if (typeof content !== 'string' && name === 'claude') {
      const value = content.map(part => part.type === 'text' ? part : { ...part, type: 'image-data' as const });
      messages.push({ role: 'tool', content: [{ ...result, output: { type: 'content', value } }] });
      continue;
    }
    let value = '';
    if (typeof content === 'string') value = content;
    else {
      const label = (toolName === 'search_manual' ? 'Manual figure' : 'LCD') + ' (' + toolCallId + ')';
      for (const part of content) {
        if (part.type === 'text') value += part.text;
        else screenshots.push({ role: 'user', content: [
          { type: 'text', text: label },
          { type: 'image', image: part.data, mediaType: part.mediaType },
        ] });
      }
      if (!value) value = label;
    }
    messages.push({ role: 'tool', content: [{ ...result, output: { type: 'text', value } }] });
  }
  return [...messages, ...screenshots];
}
