import { sequenceEn } from '../locales/sequence-en.js';
import type { SequenceDiagnostic } from './diagnostic.js';
import { sequenceInputSchema, type SequenceInput } from './input.js';
import type { SequenceReply } from './result.js';

export function rejected(total: number, step: number | null, code: string, diagnostic: SequenceDiagnostic): SequenceReply {
  return { diagnostic, lcd: null, result: {
    status: 'rejected', executed: 0, total, steps: [], stack: null, display: null, printer: null,
    error: { step, code, message: sequenceEn[diagnostic], inputSent: false },
  } };
}

// Preflight checks the full task. Report positions in the submitted suffix
// without losing the original cause or implying a second execution.
export function rebaseRejection(reply: SequenceReply, total: number, offset: number): SequenceReply {
  const { result } = reply;
  if (result.status !== 'rejected') throw Error('Preflight cannot execute device steps');
  const { step } = result.error;
  return { ...reply, result: { ...result, total,
    error: { ...result.error, step: step && step > offset ? step - offset : null } } };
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
    return rejected(total, null, 'invalid_input', 'stepCount');
  }
  const key = issue.path[2];
  const diagnostic = key === 'push' ? 'invalidPush'
    : key === 'cmd' ? 'invalidCommand'
    : key === 'keys' ? 'invalidKeys'
    : 'invalidStep';
  return rejected(total, step, 'invalid_input', diagnostic);
}
