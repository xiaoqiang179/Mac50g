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
  { path: ['levels'], message: '必须从栈顶第 1 层连续读到栈底' });

const snapshot = sequenceStackSchema.nullable();
const step = z.strictObject({ step: position, op: sequenceStepSchema, stack: snapshot });
const display = z.strictObject({
  text: z.string(), softkeys: z.array(z.string()).length(6),
});

// HP printer bytes include control codes. Decoded text length cannot recover the byte count.
const printer = z.discriminatedUnion('available', [
  z.strictObject({ available: z.literal(true), text: z.string(), bytes: count })
    .refine(p => p.bytes > 0 || p.text === '', { message: '零字节的纸带增量不能含有文本' }),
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
    if (r.error.step !== null && r.error.step > r.total) fail(['error', 'step'], '错误位置超出提交范围');
    return;
  }
  // executed counts only the confirmed prefix. Keep attempts with lost
  // receipts. Unsent steps have no recorded state.
  if (r.status === 'completed') {
    if (r.executed !== r.total || r.steps.length !== r.total) fail(['executed'], '完成时必须确认所有步骤');
    if (!r.printer.available) fail(['printer'], '纸带基线失效时无法确认副作用');
  } else {
    if (r.executed >= r.total || r.error.step !== r.executed + 1) {
      fail(['error', 'step'], '失败位置必须紧接已确认的步骤');
    }
    const attempts = r.executed + (r.error.inputSent === false ? 0 : 1);
    if (r.steps.length !== attempts) fail(['steps'], '尝试步数与发键情况不符');
  }
  r.steps.forEach((s, i) => {
    if (s.step !== i + 1) fail(['steps', i, 'step'], '步骤编号必须从 1 连续递增');
    if (i < r.executed && s.stack === null) fail(['steps', i, 'stack'], '已确认步骤缺少完整栈');
  });
  if (r.steps.length && !sameStack(r.stack, r.steps.at(-1)!.stack)) {
    fail(['stack'], '最终栈与最后一次尝试的现场不同');
  }
});

export type SequenceResult = z.infer<typeof sequenceResultSchema>;
export type SequenceStack = z.infer<typeof sequenceStackSchema>;

// Keep the attachment outside model JSON. Leave a missing frame null
// instead of substituting another step's image.
const lcd = z.strictObject({
  type: z.literal('image'), mediaType: z.literal('image/png'),
  data: z.base64().refine(s => s.startsWith('iVBORw0KGgoAAAANSUhEU'), 'LCD 附件缺少 PNG 文件头'),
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
  { message: '结果与提交的操作不一致' });
