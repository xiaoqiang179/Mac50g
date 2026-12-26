import { z } from 'zod';
import { sequenceEn } from '../locales/sequence-en.js';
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
      return { diagnostic: 'replayCancelled', lcd: null, result: {
        status: 'interrupted', total, executed: 0, steps: [], stack: null, display: null, printer: null,
        error: { code: 'cancelled', message: sequenceEn.replayCancelled, step: 1, inputSent: false },
      } };
    }
    if (this.uncertain) return rejected(total, null, 'unknown_state', 'priorUnknown');
    const sample = this.samples[this.cursor];
    if (!sample || sample.input.steps.length !== total) {
      return rejected(total, null, 'replay_mismatch', 'noRecording');
    }
    const mismatch = request.steps.findIndex((s, i) => !sameStep(s, sample.input.steps[i]));
    if (mismatch !== -1) return rejected(total, mismatch + 1, 'replay_mismatch', 'replayMismatch');
    this.cursor++;
    // A lost receipt blocks the next recorded write. Never replay random generation or printing.
    this.uncertain = sample.reply.result.status === 'unknown';
    return sample.reply;
  }
}
