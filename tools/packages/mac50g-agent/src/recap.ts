import type { AgentResult } from './agent.js';
import type { Checkpoint } from './checkpoint.js';

export function localAnswer(answer: string): AgentResult {
  return { answer, verified: false, readBack: false, mismatch: false, keys: [], toolCallCount: 0 };
}

// 复盘不使用客户端携带的历史文本，也不申请计算器写锁。
export function recap(intent: string, checkpoint?: Checkpoint) {
  // 已停用的对象查询不能进入模型，也不应触发设备访问。
  if (/^(?:\/objects|查看对象|对象列表)(?:\s*#\d+)?$/i.test(intent.trim())) {
    return localAnswer('旧版对象列表已停用。可用 /recap 查看本会话上次实际按键记录。');
  }
  if (!/复盘|(?:刚才|刚刚|上次|之前).*(?:按|操作|步骤)|how did you (?:press|enter|calculate)|^\/recap\b/i.test(intent)) return;
  const task = checkpoint?.snapshot();
  if (!task?.writes.length) return localAnswer('缺少关联任务的实际按键记录，无法复盘。没有操作计算器。');
  const lines = task.writes.map((write, i) => {
    const keys = write.accepted.join(' ');
    const state = { requested: '已请求', accepted: '已接收', executed: '已观察变化',
      verified: '已验证', unknown: '结果未知' }[write.state];
    const note = write.stack ? '栈顶 ' + write.stack : write.displayText?.split('\n').slice(-2).join(' ');
    return [String(i + 1) + '. ' + state, keys || '缺少已接收按键', note, write.error].filter(Boolean).join(' ');
  });
  return localAnswer(['上次任务「' + task.intent + '」的记录', ...lines, '本次复盘未发键。'].join('\n\n'));
}
