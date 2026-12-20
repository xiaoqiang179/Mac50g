import type { AgentResult } from './agent.js';
import type { Checkpoint } from './checkpoint.js';
import { describeObject } from './object-memory.js';

export function localAnswer(answer: string): AgentResult {
  return { answer, verified: false, readBack: false, mismatch: false, keys: [], toolCallCount: 0 };
}

// 复盘不使用客户端携带的历史文本，也不申请计算器写锁。
export function recap(intent: string, checkpoint?: Checkpoint) {
  const query = /^(?:\/objects|查看对象|对象列表)(?:\s*#(\d+))?$/i.exec(intent.trim());
  if (query) {
    const items = (checkpoint?.objects() ?? []).filter(item => !query[1] || item.id === Number(query[1]));
    return localAnswer(items.map(item => describeObject(item, !!query[1])).join('\n\n') ||
      '当前会话没有对应的已核实对象。');
  }
  if (!/复盘|(?:刚才|刚刚|上次|之前).*(?:按|操作|步骤)|how did you (?:press|enter|calculate)|^\/recap\b/i.test(intent)) return;
  const task = checkpoint?.snapshot();
  if (!task?.writes.length) return localAnswer('缺少关联任务的实际按键记录，无法复盘。没有操作计算器。');
  const lines = task.writes.map((write, i) => {
    const keys = write.accepted.join(' ');
    const state = { requested: '已请求', accepted: '已接收', executed: '已观察变化',
      verified: '已验证', unknown: '结果未知' }[write.state];
    const menu = keys === 'leftShift four down enter down enter' ? '（CALC → LIMITS & SERIES → lim）'
      : keys === 'variable enter zero rightShift negate' ? '（输入 X=0）' : '';
    const note = write.stack ? '栈顶 ' + write.stack : write.displayText?.split('\n').slice(-2).join(' ');
    return [String(i + 1) + '. ' + state, keys || '缺少已接收按键', menu, note, write.error].filter(Boolean).join(' ');
  });
  return localAnswer(['上次任务「' + task.intent + '」的记录', ...lines, '本次复盘未发键。'].join('\n\n'));
}
