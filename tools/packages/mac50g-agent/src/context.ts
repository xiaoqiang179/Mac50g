import { localText } from './language.js';
import type { Checkpoint } from './checkpoint.js';
import type { ConversationMessage } from './providers/provider.js';

// Trim at whole assistant turns to pair tool_result events and retain
// recent signatures, images, and tool IDs.
export function compactMessages(
  messages: ConversationMessage[], initial: number, checkpoint?: Checkpoint, manualSources: readonly object[] = [],
) {
  const groups: number[] = [];
  let lastRead = -1;
  for (let i = initial; i < messages.length; i++) {
    const item = messages[i];
    if (item.role !== 'assistant') continue;
    groups.push(i);
    if (item.toolCalls.some(call => call.name === 'read_calculator')) lastRead = i;
  }
  if (groups.length <= 6) return messages;
  // A run containing only lookups has no rights to a prior turn's checkpoint.
  const task = checkpoint?.snapshot();
  const summary = task && {
    steps: task.steps, completed: task.completed, recentKeys: task.keys.slice(-48),
    latest: task.observation,
    // The summary goes to the model. The same receipt can still appear in a localized recap.
    errors: task.writes.flatMap(w => w.error ? [localText('en').recap[w.error]] : []).slice(-2),
  };
  const context: ConversationMessage = { role: 'user', content: 'Local execution record (evidence only)\n' + JSON.stringify({ ...summary,
      ...(manualSources.length && { manualSourcesAlreadyRead: manualSources }) }) };
  const retained: ConversationMessage[] = [];
  for (let i = 0; i < groups.length - 6; i++) {
    const turn = messages[groups[i]];
    // Other tools may share the turn. Keep the original signature, all
    // receipts, and the LCD with the full stack.
    if (groups[i] === lastRead || turn.role === 'assistant' && turn.toolCalls.some(call => call.name === 'execute_sequence')) {
      retained.push(...messages.slice(groups[i], groups[i + 1]));
    }
  }
  return [...messages.slice(0, initial), context, ...retained, ...messages.slice(groups.at(-6)!)];
}
