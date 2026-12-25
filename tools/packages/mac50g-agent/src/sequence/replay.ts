import { z } from 'zod';
import { parseSequence, rejected } from './validation.js';
export { parseSequence as preflightSequence } from './validation.js';
import { sameStep, sequenceRecordSchema, type SequenceReply } from './result.js';

export interface SequenceExecutor {
  execute(input: unknown, signal?: AbortSignal): Promise<SequenceReply>;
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
    const request = parseSequence(input);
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
