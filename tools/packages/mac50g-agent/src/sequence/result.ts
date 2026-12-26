import { z } from 'zod';
import { sequenceEn } from '../locales/sequence-en.js';
import type { SequenceDiagnostic } from './diagnostic.js';
import { MAX_SEQUENCE_STEPS, sequenceInputSchema, sequenceStepSchema, type SequenceStep } from './input.js';

const position = z.int().positive();
const count = z.int().nonnegative();
const knownType = z.enum(['integer', 'real', 'complex', 'list', 'vector', 'matrix', 'algebraic', 'name', 'string']);

// Distinguish an undecodable object from a level that could not be read.
const level = z.union([
  z.strictObject({ level: position, type: knownType, value: z.string().min(1) }),
  z.strictObject({ level: position, type: z.literal('unknown'), value: z.null() }),
]);

export const sequenceStackSchema = z.strictObject({
  depth: count, levels: z.array(level),
}).refine(s => s.levels.length === s.depth && s.levels.every((v, i) => v.level === i + 1),
  { path: ['levels'], message: 'Stack levels must be consecutive from level 1 through the bottom' });

const snapshot = sequenceStackSchema.nullable();
const step = z.strictObject({ step: position, op: sequenceStepSchema, stack: snapshot });
const display = z.strictObject({
  text: z.string(), softkeys: z.array(z.string()).length(6),
});

// HP printer bytes include control codes. Decoded text length cannot recover the byte count.
const printer = z.discriminatedUnion('available', [
  z.strictObject({ available: z.literal(true), text: z.string(), bytes: count })
    .refine(p => p.bytes > 0 || p.text === '', { message: 'A zero-byte paper delta cannot contain text' }),
  z.strictObject({ available: z.literal(false), text: z.null(), bytes: z.null() }),
]);
const error = z.strictObject({
  code: z.string().trim().min(1), message: z.string().trim().min(1),
  step: position.nullable(), inputSent: z.boolean().nullable(),
});
const fields = {
  executed: count, total: position.max(MAX_SEQUENCE_STEPS), steps: z.array(step).max(MAX_SEQUENCE_STEPS),
  stack: snapshot, display: display.nullable(), printer: printer.nullable(),
};

function sameStack(a: z.infer<typeof snapshot>, b: z.infer<typeof snapshot>) {
  return a === b || (a !== null && b !== null && a.depth === b.depth &&
    a.levels.every((v, i) => v.type === b.levels[i]?.type && v.value === b.levels[i]?.value));
}

export const sequenceResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ ...fields, status: z.literal('completed'), stack: sequenceStackSchema, display, printer }),
  // Report original array lengths even for rejected empty or oversized input.
  // Truncation would disguise an invalid request.
  z.strictObject({
    status: z.literal('rejected'), executed: z.literal(0), total: count, steps: z.tuple([]),
    stack: z.null(), display: z.null(), printer: z.null(),
    // inputSent covers task steps. Record ON before preflight separately from the model's first step.
    error: error.extend({ inputSent: z.literal(false), wake: z.enum(['sent', 'unknown']).optional() }),
  }),
  z.strictObject({ ...fields, status: z.literal('interrupted'), error: error.extend({ inputSent: z.boolean() }) }),
  z.strictObject({ ...fields, status: z.literal('unknown'), error: error.extend({ inputSent: z.literal(true).nullable() }) }),
]).superRefine((r, ctx) => {
  const fail = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
  if (r.status === 'rejected') {
    if (r.error.step !== null && r.error.step > r.total) fail(['error', 'step'], 'The error step exceeds the number of submitted steps');
    return;
  }
  // executed counts only the confirmed prefix. Keep attempts with lost
  // receipts. Unsent steps have no recorded state.
  if (r.status === 'completed') {
    if (r.executed !== r.total || r.steps.length !== r.total) fail(['executed'], 'Completion requires confirmation of every step');
    if (!r.printer.available) fail(['printer'], 'An invalid paper baseline prevents verification of side effects');
  } else {
    if (r.executed >= r.total || r.error.step !== r.executed + 1) {
      fail(['error', 'step'], 'The failing step must immediately follow the confirmed prefix');
    }
    const attempts = r.executed + (r.error.inputSent === false ? 0 : 1);
    if (r.steps.length !== attempts) fail(['steps'], 'The attempt count does not match the input receipt');
  }
  r.steps.forEach((s, i) => {
    if (s.step !== i + 1) fail(['steps', i, 'step'], 'Step numbers must be consecutive from 1');
    if (i < r.executed && s.stack === null) fail(['steps', i, 'stack'], 'A confirmed step is missing its full stack');
  });
  if (r.steps.length && !sameStack(r.stack, r.steps.at(-1)!.stack)) {
    fail(['stack'], 'The final stack differs from the last attempted step');
  }
});

export type SequenceResult = z.infer<typeof sequenceResultSchema>;
export type SequenceStack = z.infer<typeof sequenceStackSchema>;

// Keep the attachment outside model JSON. Leave a missing frame null
// instead of substituting another step's image.
const lcd = z.strictObject({
  type: z.literal('image'), mediaType: z.literal('image/png'),
  data: z.base64().refine(s => s.startsWith('iVBORw0KGgoAAAANSUhEU'), 'The LCD attachment lacks a PNG header'),
});
export const sequenceReplySchema = z.strictObject({
  result: sequenceResultSchema, lcd: lcd.nullable(),
  // Internal metadata only. Neither this key nor the alternate translation
  // belongs in the model's result. Older recordings need no key.
  diagnostic: z.enum(Object.keys(sequenceEn) as SequenceDiagnostic[]).optional(),
}).refine(r => r.result.status !== 'rejected' || r.lcd === null, {
  path: ['lcd'], message: 'A rejected sequence cannot include an LCD frame',
}).refine(r => !r.diagnostic || r.result.status !== 'completed' &&
  r.result.error.message === sequenceEn[r.diagnostic], {
  path: ['diagnostic'], message: 'The diagnostic must match the host error',
});
export type SequenceReply = z.infer<typeof sequenceReplySchema>;

export function sameStep(a: SequenceStep, b: SequenceStep): boolean {
  if ('push' in a) return 'push' in b && a.push === b.push;
  if ('cmd' in a) return 'cmd' in b && a.cmd === b.cmd;
  return 'keys' in b && a.keys.length === b.keys.length && a.keys.every((key, i) => b.keys[i] === key);
}

// Match results to the actual submission. Require readback only for the attempted prefix.
export const sequenceRecordSchema = z.strictObject({ input: sequenceInputSchema, reply: sequenceReplySchema })
  .refine(({ input, reply: { result } }) => result.total === input.steps.length &&
    result.steps.every((s, i) => i < input.steps.length && sameStep(s.op, input.steps[i])),
  { message: 'The result does not match the submitted operations' });
