import type { ConversationMessage } from '../providers/provider.js';

// The host lacks a tokenizer for arbitrary endpoints. Estimate conservatively
// and leave room for instructions, tool definitions and the next response.
export function contextBytes(windowTokens?: number) {
  const tokens = windowTokens && Number.isSafeInteger(windowTokens) && windowTokens > 0 ? windowTokens : 32_768;
  return Math.floor(tokens * 1.5);
}

function cost(message: ConversationMessage) {
  if (typeof message.content === 'string') return Buffer.byteLength(JSON.stringify(message));
  return message.content.reduce((bytes, part) =>
    bytes + (part.type === 'image' ? 2048 : Buffer.byteLength(part.text)), 64);
}

function observations(message: ConversationMessage) {
  if (message.role !== 'tool_result') return [];
  const parts = typeof message.content === 'string'
    ? [{ type: 'text', text: message.content } as const] : message.content;
  const tags: string[] = [];
  for (const part of parts) {
    if (part.type !== 'text' || !part.text.trimStart().startsWith('{')) continue;
    try {
      const value = JSON.parse(part.text);
      const role = value.role === 'sandbox' ? 'sandbox' : 'foreground';
      if (value.stack || value.display || value.inputRevision != null) tags.push(role);
      if (value.error || value.stop || value.inputSent === null) tags.push(role + '/issue');
    } catch { /* Free-form excerpts cannot establish device state. */ }
  }
  return tags;
}

// Compress between exchanges only. Never separate a result from the original
// assistant message, its siblings or the provider's private replay metadata.
export function workingContext(messages: ConversationMessage[], windowTokens?: number): ConversationMessage[] {
  const groups: ConversationMessage[][] = [];
  const essential = new Set<number>();
  const latest = new Map<string, number>();
  for (const message of messages) {
    if (message.role !== 'tool_result') groups.push([]);
    const group = groups.at(-1);
    if (!group || message.role === 'tool_result' && group[0]?.role !== 'assistant') continue;
    group.push(message);
    if (message.role === 'user') essential.add(groups.length - 1);
    for (const tag of observations(message)) latest.set(tag, groups.length - 1);
  }
  for (const index of latest.values()) essential.add(index);
  if (groups.length) essential.add(groups.length - 1);
  let remaining = contextBytes(windowTokens);
  const sizes = groups.map(group => group.reduce((n, message) => n + cost(message), 0));
  for (const index of essential) remaining -= sizes[index];
  for (let i = groups.length - 1; i >= 0; i--) {
    if (essential.has(i) || sizes[i] > remaining) continue;
    remaining -= sizes[i];
    essential.add(i);
  }
  // The current goal and latest observations take priority over an estimate.
  return groups.flatMap((group, i) => {
    if (!essential.has(i)) return [];
    const [first, ...outputs] = group;
    if (first.role === 'assistant') {
      const ids = new Set(first.toolCalls.map(call => call.id));
      if (outputs.some(item => item.role !== 'tool_result' || !ids.delete(item.toolCallId)) || ids.size) return [];
    }
    return group;
  });
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
function terms(text: string) {
  const result = new Set<string>();
  for (const word of segmenter.segment(text.toLowerCase())) if (word.isWordLike) result.add(word.segment);
  return result;
}

export function relevance(intent: string) {
  const requested = terms(intent);
  return (text: string) => {
    let matches = 0;
    for (const word of terms(text)) if (requested.has(word)) matches++;
    return matches;
  };
}

// Long corrections often occur at the end of a reply. Keep both ends and
// label omissions so the model can request the unabridged local record.
export function excerpt(text: string, characters: number) {
  if (text.length <= characters) return text;
  const size = Math.max(1, Math.floor(characters / 2));
  return text.slice(0, size) + ' […] ' + text.slice(-size);
}
