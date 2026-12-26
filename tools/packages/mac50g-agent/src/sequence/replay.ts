import { z } from 'zod';
import { parseSequence, rejected } from './validation.js';
export { parseSequence as preflightSequence } from './validation.js';
import { sameStep, sequenceRecordSchema, type SequenceReply } from './result.js';

export interface SequenceExecutor {
  execute(input: unknown, signal?: AbortSignal): Promise<SequenceReply>;
}

// Read-only replay has no client or lock. Copy and validate samples on
// construction to prevent later changes by callers.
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
    // A lost receipt blocks the next recorded write. Never replay random generation or printing.
    this.uncertain = sample.reply.result.status === 'unknown';
    return sample.reply;
  }
}
