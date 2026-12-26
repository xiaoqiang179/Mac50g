import type { AgentResult } from './agent.js';
import type { Checkpoint } from './checkpoint.js';

export function localAnswer(answer: string): AgentResult {
  return { answer, verified: false, readBack: false, mismatch: false, keys: [], toolCallCount: 0 };
}

// Recaps ignore client-supplied history and never acquire the calculator's write lock.
export function recap(checkpoint?: Checkpoint) {
  const task = checkpoint?.snapshot();
  if (!task?.writes.length) return { available: false, answer: '缺少关联任务的实际按键记录，无法复盘。没有操作计算器。' };
  const lines = task.writes.map((write, i) => {
    const keys = write.accepted.join(' ');
    const state = { requested: '已请求', accepted: '已接收', executed: '已观察变化',
      verified: '已验证', unknown: '结果未知' }[write.state];
    const note = write.stack ? '栈顶 ' + write.stack : write.displayText?.split('\n').slice(-2).join(' ');
    return [String(i + 1) + '. ' + state, keys || '缺少已接收按键', note, write.error].filter(Boolean).join(' ');
  });
  return { available: true, answer: ['上次任务「' + task.intent + '」的记录', ...lines, '本次复盘未发键。'].join('\n\n') };
}
