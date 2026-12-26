import { MAX_SEQUENCE_STEPS, sequenceInputSchema, type SequenceInput } from './input.js';
import type { SequenceReply } from './result.js';

export function rejected(total: number, step: number | null, code: string, message: string): SequenceReply {
  return { lcd: null, result: {
    status: 'rejected', executed: 0, total, steps: [], stack: null, display: null, printer: null,
    error: { step, code, message, inputSent: false },
  } };
}

// Format checks establish neither support nor authorization. On failure,
// consume no sample and execute no prefix.
export function parseSequence(input: unknown): SequenceInput | SequenceReply {
  const parsed = sequenceInputSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const steps = input && typeof input === 'object' && 'steps' in input ? input.steps : null;
  const total = Array.isArray(steps) ? steps.length : 0;
  const issue = parsed.error.issues[0];
  const index = issue.path[0] === 'steps' ? issue.path[1] : null;
  const step = typeof index === 'number' && index < total ? index + 1 : null;
  // Never echo unexpected model field names, sensitive values, or Zod's internal error tree.
  if (step === null) {
    return rejected(total, null, 'invalid_input', `只能提交 steps，长度为 1 到 ${MAX_SEQUENCE_STEPS} 步`);
  }
  const key = issue.path[2];
  const message = key === 'push' ? 'push 需要一个完整的 HP 对象，矩阵各行须等宽'
    : key === 'cmd' ? 'cmd 只能包含一个命令或运算符'
    : key === 'keys' ? 'keys 需要非空的 HP 按键名数组'
    : '每步只能包含 push 字符串、cmd 字符串或 keys 数组之一';
  return rejected(total, step, 'invalid_input', message);
}
