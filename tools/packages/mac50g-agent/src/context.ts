export type Variant = 'react' | 'no-plan' | 'no-rag' | 'no-layout' | 'no-semantic' | 'no-compression' | 'full';
import type { Checkpoint } from './checkpoint.js';
import type { ConversationMessage, ToolCall } from './providers/provider.js';

export function forModel(value: unknown, variant?: Variant) {
  const hideLayout = variant === 'react' || variant === 'no-layout';
  const layout = new Set(['displayLayout', 'elements', 'unrecognizedRegions', 'mainRegionUnrecognizedRatio']);
  return JSON.stringify(value, (key, field) => {
    if (hideLayout && layout.has(key)) return undefined;
    // 原始 RPL 字节只供本地解码与复查。已解码信息仍交给模型。
    return key === 'nibblesBase64' && variant !== 'no-compression' && variant !== 'react' ? undefined : field;
  });
}

// 以完整助手轮为界，避免孤立的 tool_result，保留近期签名、图像和工具编号。
export function compactMessages(
  messages: ConversationMessage[], initial: number, checkpoint: Checkpoint, variant?: Variant,
) {
  if (variant === 'no-compression' || variant === 'react') return messages;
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

// 查询重复且结果不变才计作无进展，用户原题中合法的连续按键不计入。
export function progressGuard() {
  let previous = '';
  let same = 0;
  let failedInputs = 0;
  return (call: ToolCall, reply: ConversationMessage) => {
    if (reply.role !== 'tool_result') return false;
    const failed = typeof reply.content === 'string' && reply.content.startsWith('工具调用失败');
    // 交替读屏、查手册、换键重试也会耗尽模型预算。只有新的成功输入才能重置失败计数。
    const input = ['press_keys', 'enter_number', 'enter_rpn', 'execute_plan'].includes(call.name) ||
      (call.name === 'hold_key' && call.arguments.down === true);
    if (input) failedInputs = failed ? failedInputs + 1 : 0;
    const observable = failed || /^(read_|get_|search_)/.test(call.name);
    const current = observable ? JSON.stringify([call.name, call.arguments, reply.content]) : '';
    same = current && current === previous ? same + 1 : 1;
    previous = current;
    return same >= 4 || failedInputs >= 6;
  };
}
