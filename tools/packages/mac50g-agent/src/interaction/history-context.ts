import type { ConversationMessage } from '../providers/provider.js';
import { textOnly } from '../providers/messages.js';
import type { TaskHistory } from './history.js';
import { compactOutput, evidenceTags, payload, recentOutput } from './history-payload.js';

type Options = {
  history?: TaskHistory;
  vision?: boolean;
  remainingTokens?: number;
};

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

type Request = Exclude<ConversationMessage, { role: 'tool_result' }>;
type Output = Extract<ConversationMessage, { role: 'tool_result' }>;

function complete({ head, outputs }: { head: Request; outputs: Output[] }) {
  if (head.role === 'user') return true;
  const expected = new Map(head.toolCalls.map(call => [call.id, call.name]));
  // A provider may return siblings in a different order. Require a unique
  // result with the same tool name and ID for every call before retaining it.
  return expected.size === head.toolCalls.length && outputs.length === expected.size &&
    outputs.every(result => expected.get(result.toolCallId) === result.name && expected.delete(result.toolCallId));
}

function exchanges(messages: ConversationMessage[]) {
  const groups: { head: Request; outputs: Output[] }[] = [];
  for (const message of messages) {
    if (message.role !== 'tool_result') groups.push({ head: message, outputs: [] });
    else {
      const group = groups.at(-1);
      if (group?.head.role === 'assistant') group.outputs.push(message);
    }
  }
  return groups.filter(complete);
}

// Assign each fact to its freshest complete exchange. An unresolved write
// stays available even if a later tool returned a different error.
function prioritize(messages: ConversationMessage[]) {
  const newest = new Map<string, Set<string>>();
  const groups = exchanges(messages).map(({ head, outputs }) => {
    const rows = outputs.map(output => {
      const data = payload(output);
      const tags = data ? evidenceTags(data) : [];
      const keep = new Set<string>();
      for (const tag of tags) newest.set(tag, keep);
      return { output, data, keep, observation: !!tags.length || !!data?.historical };
    });
    return { head, rows };
  });
  for (const [tag, keep] of newest) keep.add(tag);
  return groups;
}

// Keep goals, current facts and the latest complete exchange. Project tool
// output only for this request. The original transcript and replay stay intact.
export function workingContext(messages: ConversationMessage[], windowTokens?: number,
    options: Options = {}): ConversationMessage[] {
  const budget = options.remainingTokens ?? Infinity;
  const available = Math.min(contextBytes(windowTokens), Math.max(0, Math.floor(budget * 1.5)));
  const groups = prioritize(options.vision === false ? textOnly(messages) : messages);
  const last = groups.at(-1);
  const selected = new Map<typeof groups[number], ConversationMessage[]>();

  function retain(group: typeof groups[number], allowance = Infinity) {
    if (cost(group.head) > allowance) return 0;
    const items: ConversationMessage[] = [group.head];
    for (const { output, data, keep } of group.rows) {
      if (!data) items.push(output);
      else if (group === last) items.push(recentOutput(output, data, available / 2, options.history));
      else items.push(compactOutput(output, data, keep, options.history));
    }
    const size = items.reduce((sum, message) => sum + cost(message), 0);
    if (size > allowance) return 0;
    selected.set(group, items);
    return size;
  }

  // Delay historical lookups until an exchange has room. The size of the
  // current exchange also bounds older device details in very large windows.
  const current = last ? retain(last) : 0;
  let remaining = available - current;
  for (const group of groups) {
    if (group !== last && (group.head.role === 'user' || group.rows.some(row => row.keep.size))) {
      remaining -= retain(group);
    }
  }
  let older = Math.min(current, Math.floor(available / 8));
  for (let i = groups.length - 1; i >= 0 && remaining > 0; i--) {
    const group = groups[i];
    if (selected.has(group)) continue;
    const evidence = group.rows.some(row => row.observation);
    const spent = retain(group, evidence ? Math.min(remaining, older) : remaining);
    if (evidence) older -= spent;
    remaining -= spent;
  }
  return groups.flatMap(group => selected.get(group) ?? []);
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
