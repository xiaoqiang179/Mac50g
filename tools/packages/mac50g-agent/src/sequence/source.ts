import { commandPaths } from './command.js';
import type { SequenceStep } from './input.js';
import { decodeRawObject } from './raw-object.js';

export interface InputGrant {
  value: string;
}

// 只为审阅收集提案中的录入，不能从题面或历史恢复权限。每次录入独占一项，等值也不合并。
// 原始键可以跨步，命令与完整对象结束后都要重新计起。未知或混合路径由整段编译拒绝。
export function proposedInputs(steps: readonly SequenceStep[]): InputGrant[] {
  const inputs: InputGrant[] = [];
  const commands = steps.some(step => 'keys' in step) ? commandPaths() : [];
  let pending: string[] = [];
  for (const step of steps) {
    if (!('keys' in step)) {
      pending = [];
      if ('push' in step) inputs.push({ value: step.push });
      continue;
    }
    pending = pending.concat(step.keys);
    if (pending.at(-1) === 'enter') {
      const value = decodeRawObject(pending);
      if (value !== undefined) inputs.push({ value });
      pending = [];
    } else if (commands.some(c => c.keys.length === pending.length && c.keys.every((k, i) => pending[i] === k))) {
      pending = [];
    }
  }
  return inputs;
}
