import { decodeStackObject, HP50G_KEYS } from '@mac50g/shared';
import { z } from 'zod';
import { parseDisplayHeader } from '../calculator-state.js';
import { paperDelta, readPaper, type PaperSnapshot } from '../sequence/paper.js';
import { MAX_STACK_DEPTH, MAX_STACK_NIBBLES } from '../sequence/readback.js';
import type { SequenceStack } from '../sequence/result.js';
import { SandboxFailure } from './client.js';
import { focus, screenKind } from './input.js';

const count = z.int().nonnegative();
const key = z.enum(HP50G_KEYS);
const id = z.uuid();
const display = z.strictObject({
  kind: screenKind, text: z.string().max(8192), modifiers: count.max(7), focus: focus.optional(),
  unrecognizedInkRatio: z.number().min(0).max(1),
  softKeys: z.array(z.strictObject({
    key, state: z.enum(['labeled', 'blank', 'unreadable', 'absent']), label: z.string().max(64).optional(),
  })).length(6).refine(slots => slots.every((slot, i) =>
    slot.key === 'soft' + (i + 1) && (slot.state === 'labeled' ? !!slot.label?.trim()
      : slot.state === 'blank' ? slot.label === '' : slot.label === undefined))),
});

const frame = z.strictObject({
  canOpenDocument: z.literal(true).optional(),
  algebraicValue: z.string().max(21).regex(/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?$/).optional(),
  role: z.literal('sandbox'), conversation: id, task: z.int().positive(),
  instance: id, session: id, revision: count, sequence: z.int().positive(),
  outcome: z.enum(['completed', 'screenChanged', 'romError', 'prompt', 'timedOut', 'stopped']),
  stop: z.enum(['interrupted', 'input', 'instructions', 'elapsed', 'paper']).optional(),
  checkpoint: id.optional(), usage: z.strictObject({ keys: count, instructions: count, paperBytes: count }),
  requested: count.max(64), submitted: count.max(64),
  evaluation: z.strictObject({
    position: z.int().min(1).max(64), depth: count.max(MAX_STACK_DEPTH - 1), body: z.string().max(512).optional(),
  }).optional(),
  confirmed: z.array(z.array(key).min(1).max(3)).max(64),
  edges: z.array(z.strictObject({ row: count.max(255), mask: count.positive().max(65535), pressed: z.boolean() })).max(128),
  display: display.optional(), png: z.string().max(128 * 1024).optional(),
  stack: z.array(z.string().max(350_000)).max(MAX_STACK_DEPTH).optional(),
  paper: z.string().max(1_400_000).optional(), paperID: id.optional(), paperText: z.string().max(1 << 20).optional(),
  paperLines: count.optional(), graphicsLines: count.optional(),
  legends: z.array(z.strictObject({
    key, normal: z.string(), leftShift: z.string(), rightShift: z.string(), alpha: z.string(),
    liveLCDSlot: z.int().min(1).max(6).optional(),
  })).length(HP50G_KEYS.length).refine(items => items.every((v, i) => v.key === HP50G_KEYS[i])).optional(),
});
export type NativeFrame = z.infer<typeof frame>;
export interface SandboxOwner { conversation: string; task: number }
export type Scope = Pick<NativeFrame, 'role' | 'conversation' | 'task' | 'instance' | 'session' | 'revision' | 'sequence'>;
export interface SandboxEvidence {
  attempt: number;
  restores?: number;
  restarts?: number;
  newPrinterBytes?: number;
  algebraicValue?: string;
  receipt?: string;
  evaluation?: NativeFrame['evaluation'];
  image?: { type: 'image'; mediaType: 'image/png'; data: string };
  display?: z.infer<typeof display>;
  printer?: { text: string; bytes: number; addedBytes?: number };
  stack: SequenceStack | null;
}

function invalid(): never { throw new SandboxFailure('invalidFrame'); }

// Check the host-assigned owner and machine lineage before reading or logging a single private field.
export function verifyFrame(value: unknown, owner: SandboxOwner, action: string, before?: Scope) {
  const result = frame.safeParse(value);
  if (!result.success) invalid();
  const raw = result.data;
  const { role, conversation, task, instance, session, revision, sequence, outcome, stop } = raw;
  if (conversation !== owner.conversation || task !== owner.task) invalid();
  if (!before) {
    if (action !== 'start' || revision !== 0) invalid();
  } else if (action === 'restart') {
    if (instance === before.instance || session === before.session || revision !== 0) invalid();
  } else {
    if (instance !== before.instance || sequence <= before.sequence ||
        (action === 'restore' ? revision !== before.revision + 1 || session === before.session
          : revision !== before.revision || session !== before.session)) invalid();
  }
  const scope: Scope = { role, conversation, task, instance, session, revision, sequence };
  const { confirmed, edges, requested, submitted } = raw;
  const input = action === 'run' || action === 'program';
  if ((action === 'save') !== !!raw.checkpoint || (outcome === 'stopped') !== !!stop ||
      input !== (requested > 0) || confirmed.length > submitted || submitted > requested ||
      outcome === 'completed' && confirmed.length !== requested ||
      (action === 'start' || action === 'restart') !== !!raw.legends) invalid();

  // The native host matches every named key against its actual matrix position. Check release
  // and group boundaries independently here, including an interrupted final gesture.
  let index = 0;
  const identity = (e: NativeFrame['edges'][number]) => e.row + '/' + e.mask;
  for (const keys of confirmed) {
    const group = edges.slice(index, index + keys.length * 2);
    if (group.length !== keys.length * 2 || new Set(keys).size !== keys.length ||
        keys.some((_, i) => !group[i].pressed || group.at(-1 - i)!.pressed ||
          identity(group[i]) !== identity(group.at(-1 - i)!))) invalid();
    index += group.length;
  }
  const remaining = edges.slice(index);
  if (raw.evaluation) {
    const gesture = confirmed[raw.evaluation.position - 1];
    if (!raw.display || gesture?.length !== 1 || gesture[0] !== 'evaluate') invalid();
  }
  if (outcome !== 'stopped' && (remaining.length || confirmed.length !== submitted)) invalid();
  if (remaining.length) {
    const held = new Set<string>();
    for (const e of remaining) {
      if (e.pressed === held.has(identity(e))) invalid();
      if (e.pressed) held.add(identity(e));
      else held.delete(identity(e));
    }
    if (held.size || remaining.length > 6 || submitted !== confirmed.length + 1) invalid();
  }
  if (outcome === 'stopped' || outcome === 'timedOut') {
    if (raw.display || raw.stack || raw.png || raw.paper !== undefined) invalid();
  } else if (!raw.display || !raw.png || raw.display.kind !== 'mainStack' && raw.stack ||
      outcome === 'romError' && raw.display.kind !== 'error' || outcome === 'prompt' && raw.display.kind !== 'prompt') {
    invalid();
  }
  if (raw.algebraicValue !== undefined) {
    const last = confirmed.at(-1);
    if (action !== 'run' || outcome !== 'completed' || last?.length !== 1 || last[0] !== 'enter' ||
        raw.display?.kind !== 'algebraic' || raw.display.modifiers || raw.display.focus ||
        parseDisplayHeader(raw.display.text).mode !== 'ALG' ||
        raw.display.text.trim().split(/\s+/).at(-1) !== raw.algebraicValue) invalid();
  }
  return { raw, scope };
}

function decodeStack(objects: string[]): SequenceStack {
  let remaining = MAX_STACK_NIBBLES;
  const levels = objects.map((object, index) => {
    const data = Buffer.from(object, 'base64');
    if (data.toString('base64') !== object || data.length < 5 || data.length > remaining || data.some(n => n > 15)) invalid();
    remaining -= data.length;
    return { level: index + 1, ...(decodeStackObject(object) ?? { type: 'unknown' as const, value: null }) };
  });
  return { depth: levels.length, levels };
}

// Raw object nibbles, roll identity and paper bytes never enter prompts, logs or web events.
export function evidenceFor(raw: NativeFrame, attempt: number, receipt: string, prior?: PaperSnapshot) {
  const evidence: SandboxEvidence = { attempt, stack: null };
  if (!raw.display || !raw.png) return { evidence, paper: undefined };
  const data = Buffer.from(raw.png, 'base64');
  if (!raw.png.startsWith('iVBORw0KGgoAAAANSUhEU') || data.toString('base64') !== raw.png ||
      data.length < 57 || data.readUInt32BE(16) !== 524 || data.readUInt32BE(20) !== 320 ||
      data.subarray(-12).toString('hex') !== '0000000049454e44ae426082') invalid();
  evidence.receipt = receipt;
  if (raw.evaluation) evidence.evaluation = raw.evaluation;
  evidence.display = raw.display;
  evidence.image = { type: 'image', mediaType: 'image/png', data: raw.png };
  if (raw.algebraicValue !== undefined) evidence.algebraicValue = raw.algebraicValue;
  if (raw.stack) evidence.stack = decodeStack(raw.stack);
  const paper = raw.paper === undefined ? undefined : readPaper({
    available: true, paperID: raw.paperID, rawBase64: raw.paper, bytes: Buffer.byteLength(raw.paper, 'base64'),
    lineCount: raw.paperLines, graphicsLineCount: raw.graphicsLines, text: raw.paperText,
  }) ?? invalid();
  if (paper) {
    const delta = prior && paperDelta(prior, paper);
    evidence.printer = { text: paper.text, bytes: paper.bytes, ...(delta?.available && { addedBytes: delta.bytes }) };
  }
  return { evidence, paper };
}

// A read or checkpoint can preserve the confirmed LCD scalar only on the identical frame.
// A new task, input, restore or restart must prove its own result even if the digits happen to match.
export function retainAlgebraicValue(action: string, prior: SandboxEvidence | undefined, current: SandboxEvidence) {
  if ((action === 'observe' || action === 'save') && prior?.algebraicValue !== undefined &&
      current.attempt === prior.attempt && current.receipt && current.display?.kind === 'algebraic' &&
      !current.display.modifiers && !current.display.focus && current.display.text === prior.display?.text &&
      current.image && current.image.data === prior.image?.data) current.algebraicValue = prior.algebraicValue;
}
