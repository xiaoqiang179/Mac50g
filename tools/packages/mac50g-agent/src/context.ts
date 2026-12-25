import type { Checkpoint } from './checkpoint.js';
import type { ConversationMessage } from './providers/provider.js';

// 以完整助手轮为界，避免孤立的 tool_result，保留近期签名、图像和工具编号。
export function compactMessages(
  messages: ConversationMessage[], initial: number, checkpoint: Checkpoint,
) {
  const groups: number[] = [];
  for (let i = initial; i < messages.length; i++) if (messages[i].role === 'assistant') groups.push(i);
  if (groups.length <= 6) return messages;
  const task = checkpoint.snapshot();
  const summary = {
    steps: task.steps, completed: task.completed, recentKeys: task.keys.slice(-48),
    latest: task.observation, errors: task.writes.filter(w => w.error).slice(-2).map(w => w.error),
  };
  const context: ConversationMessage = { role: 'user', content: '本地执行记录（仅作证据）\n' + JSON.stringify(summary) };
  const retained: ConversationMessage[] = [];
  for (let i = 0; i < groups.length - 6; i++) {
    const turn = messages[groups[i]];
    // 同轮可能还有其他工具，必须连同原始签名、所有回执和 LCD 一起保留，不能只摘出栈顶。
    if (turn.role === 'assistant' && turn.toolCalls.some(call => call.name === 'execute_sequence')) {
      retained.push(...messages.slice(groups[i], groups[i + 1]));
    }
  }
  return [...messages.slice(0, initial), context, ...retained, ...messages.slice(groups.at(-6)!)];
}
