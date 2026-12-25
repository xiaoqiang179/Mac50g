import { z } from 'zod';
import { MAX_SEQUENCE_STEPS, sequenceInputSchema, type SequenceInput } from './input.js';
import { sameStep, sequenceRecordSchema, type SequenceReply } from './result.js';

export interface SequenceExecutor {
  execute(input: unknown, signal?: AbortSignal): Promise<SequenceReply>;
}

function rejected(total: number, step: number | null, code: string, message: string): SequenceReply {
  return { lcd: null, result: {
    status: 'rejected', executed: 0, total, steps: [], stack: null, display: null, printer: null,
    error: { step, code, message, inputSent: false },
  } };
}

// 只做格式预检，不能据此认定设备支持或用户已授权。失败时不取样本，也不执行前缀。
export function preflightSequence(input: unknown): SequenceInput | SequenceReply {
  const parsed = sequenceInputSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const steps = input && typeof input === 'object' && 'steps' in input ? input.steps : null;
  const total = Array.isArray(steps) ? steps.length : 0;
  const issue = parsed.error.issues[0];
  const index = issue.path[0] === 'steps' ? issue.path[1] : null;
  const step = typeof index === 'number' && index < total ? index + 1 : null;
  // 不回显模型附带的未知字段名、敏感值或 Zod 的内部错误树。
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

// 只读实现不持有客户端或锁。样本在构造时复制并校验，以免调用者事后改写现场。
export class SequenceReplay implements SequenceExecutor {
  private readonly samples: z.infer<typeof sequenceRecordSchema>[];
  private cursor = 0;
  private uncertain = false;

  constructor(samples: readonly unknown[]) {
    this.samples = z.array(sequenceRecordSchema).parse(samples);
  }

  async execute(input: unknown, signal?: AbortSignal): Promise<SequenceReply> {
    const request = preflightSequence(input);
    if ('result' in request) return request;
    const total = request.steps.length;
    if (signal?.aborted) {
      return { lcd: null, result: {
        status: 'interrupted', total, executed: 0, steps: [], stack: null, display: null, printer: null,
        error: { code: 'cancelled', message: '操作已取消', step: 1, inputSent: false },
      } };
    }
    if (this.uncertain) return rejected(total, null, 'unknown_state', '前一次操作结果未知，须先复核现场');
    const sample = this.samples[this.cursor];
    if (!sample || sample.input.steps.length !== total) {
      return rejected(total, null, 'replay_mismatch', '没有与本次请求相符的回放记录');
    }
    const mismatch = request.steps.findIndex((s, i) => !sameStep(s, sample.input.steps[i]));
    if (mismatch !== -1) return rejected(total, mismatch + 1, 'replay_mismatch', '操作与回放记录不符');
    this.cursor++;
    // 丢失回执时不允许再消费下一条写入记录，尤其不能重放随机生成或打印。
    this.uncertain = sample.reply.result.status === 'unknown';
    return sample.reply;
  }
}
