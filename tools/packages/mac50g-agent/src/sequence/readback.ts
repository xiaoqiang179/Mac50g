import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { decodeStackObject } from '@mac50g/shared';
import { z } from 'zod';
import { abortable, sleep, throwIfAborted } from '../abort.js';
import { idleOff, type Status } from '../key-readback.js';
import type { MCPToolHandle } from '../mcp-client.js';
import { readSequenceDisplay, type SequenceDisplay } from './display.js';
import { readPaper, type PaperSnapshot } from './paper.js';
import type { SequenceStack } from './result.js';

export const MAX_STACK_DEPTH = 256;
export const MAX_STACK_NIBBLES = 262_144;
const rawLevels = z.array(z.object({
  level: z.int().positive(), nibbleCount: z.int().min(5).max(MAX_STACK_NIBBLES),
  nibblesBase64: z.string().max(Math.ceil(MAX_STACK_NIBBLES / 3) * 4),
})).max(MAX_STACK_DEPTH);
const capture = z.object({
  available: z.boolean(), reason: z.string().optional(), depth: z.int().nullable(),
  levels: z.unknown(), display: z.unknown(), printer: z.unknown(),
});
const shutdown = capture.extend({
  available: z.literal(false), reason: z.literal('shutdown'), depth: z.null(), levels: z.tuple([]),
  shutdownIdentities: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(MAX_STACK_DEPTH),
});

// Older hosts can serve read-only checks. Execution requires a snapshot
// whose token and ROM the host actually verified.
const device = z.object({
  sessionID: z.string().trim().min(1), model: z.literal('HP50g'), rom: z.literal('2.15'),
  ownerVerified: z.literal(true), modifiers: z.int().min(0).max(7),
  stateStamp: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  // Older hosts without counts can execute one turn but cannot confirm state across turns.
  inputRevision: z.int().nonnegative().optional(), lastWriteID: z.string().min(1).optional(),
});
type Device = z.infer<typeof device>;
const passiveStamp = device.pick({ sessionID: true, modifiers: true, inputRevision: true });
type Stamp = z.infer<typeof passiveStamp>;

interface Sample {
  stamp?: Stamp;
  device?: Device;
  frame: SequenceDisplay | null;
  paper: PaperSnapshot | null;
  objects: string[] | null;
  shutdownIdentities?: string[];
  issue?: string;
}

export interface SequenceObservation {
  // A tokenless version can invalidate a plan but cannot authorize any action.
  stamp?: Stamp;
  device?: Device;
  frame: SequenceDisplay | null;
  paper: PaperSnapshot | null;
  // Unconfirmed device RAM is never a substitute for visible RPN operands.
  deviceStack?: SequenceStack;
  stack: SequenceStack | null;
  identities: string[];
  nibbleCounts: number[];
  issue?: string;
}

function failure(issue: string): SequenceObservation {
  return { stack: null, identities: [], nibbleCounts: [], frame: null, paper: null, issue };
}

function validateLayers(value: unknown, depth: number): string[] | null {
  if (!Array.isArray(value) || value.length !== depth || depth > MAX_STACK_DEPTH) return null;
  const levels = rawLevels.safeParse(value);
  if (!levels.success) return null;
  const objects: string[] = [];
  let remaining = MAX_STACK_NIBBLES;
  for (const { level, nibbleCount, nibblesBase64 } of levels.data) {
    if (level !== objects.length + 1 || nibbleCount > remaining ||
        nibblesBase64.length !== Math.ceil(nibbleCount / 3) * 4) return null;
    const raw = Buffer.from(nibblesBase64, 'base64');
    if (raw.length !== nibbleCount || raw.toString('base64') !== nibblesBase64 || raw.some(b => b > 15)) return null;
    objects.push(nibblesBase64);
    remaining -= nibbleCount;
  }
  return objects;
}

function sample(data: z.infer<typeof capture>, depth: number, expectedInput?: string): Sample {
  const frame = readSequenceDisplay(data.display, expectedInput);
  const paper = readPaper(data.printer);
  const objects = data.available && data.depth === depth ? validateLayers(data.levels, depth) : null;
  // A missing level cannot become an unknown object. Objects read under a
  // dialog cannot establish the user stack.
  const issue = !frame?.display ? 'missing_display' : expectedInput && !frame.verifiedEntry ? 'entry_mismatch'
    : !frame.main && !frame.verifiedEntry ? 'not_main_stack'
    : !objects ? (data.reason === 'depth_limit' || data.reason === 'nibble_limit' ? data.reason : 'incomplete_stack')
    : !paper ? 'unavailable_paper' : undefined;
  return { frame, paper, objects, issue };
}

function decode({ frame, paper, objects, issue, device, stamp, shutdownIdentities }: Sample): SequenceObservation {
  // An off calculator has no verifiable main screen. Use its summary only for
  // review and wake checks, never as a decoded stack.
  if (shutdownIdentities) return { ...failure('shutdown'), identities: shutdownIdentities, paper, device };
  if (!objects) {
    return { ...failure(issue!), frame, paper, device, ...(stamp && { stamp }) };
  }
  // Compare both snapshots byte for byte before decoding. Keep raw identities local for cross-step checks.
  const identities = objects.map(value => createHash('sha256').update(value, 'base64').digest('hex'));
  const nibbleCounts = objects.map(value => Buffer.byteLength(value, 'base64'));
  const levels = objects.map((value, i) => ({
    level: i + 1, ...(decodeStackObject(value) ?? { type: 'unknown' as const, value: null }),
  }));
  // Preserve complete observations and their identities even under a popup.
  // Only the visible projection can feed task verification or object history.
  const captured = { depth: levels.length, levels };
  const visible = (frame?.main || frame?.verifiedEntry) && issue !== 'entry_mismatch';
  return { frame, paper, identities, nibbleCounts, issue, device, ...(stamp && { stamp }),
    ...(visible ? { stack: captured } : { stack: null, deviceStack: captured }) };
}

function state(s: Status | null, passive: boolean, power?: ReadOptions['power']) {
  if (!s || s.romLoaded !== true) return 'device_unavailable';
  if (s.shutdown === true && (passive || power)) {
    if (idleOff(s, !passive)) return power === 'waking' ? 'busy' : 'shutdown';
    // Locking posts a message to cancel old input. Wait for the worker to
    // drain before deciding whether to send ON.
    if (s.inputLocked === !passive && Array.isArray(s.heldKeys) && !s.heldKeys.length &&
        (s.keyboardPending === true || s.cpuIdle === false)) return 'busy';
  }
  if (s.shutdown !== false) return 'device_unavailable';
  if (s.inputLocked !== !passive) return passive ? 'device_busy' : 'lock_lost';
  if (s.cpuIdle !== true || s.keyboardPending !== false || !Array.isArray(s.heldKeys) || s.heldKeys.length) return 'busy';
  if (s.stackDepthValid !== true || !Number.isSafeInteger(s.stackDepth) || s.stackDepth! < 0) return 'invalid_depth';
}

interface ReadOptions {
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
  sessionID?: string;
  expectedInput?: string;
  passive?: boolean;
  trackVersion?: boolean;
  power?: 'review' | 'waking';
}

export async function readSequenceSnapshot(
  mcp: Pick<MCPToolHandle, 'callTool'>,
  { timeoutMs = 5000, intervalMs = 100, signal, sessionID, expectedInput, passive = false, trackVersion, power }: ReadOptions = {},
): Promise<SequenceObservation> {
  throwIfAborted(signal);
  // Read-only requests take no input lock and cannot supply initial authorization to the executor.
  if (passive && (sessionID || expectedInput || power)) return failure('invalid_snapshot');
  const timeout = AbortSignal.timeout(timeoutMs);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const read = (name: string) => {
    throwIfAborted(stop);
    return abortable(mcp.callTool(name, {}, stop), stop);
  };
  let previous: Sample | undefined;
  let issue = 'unstable_snapshot';
  try {
    for (;;) {
      const before = await read('get_status') as Status;
      // Allow a brief blank screen after queuing ON. If the display turns off
      // again after waking, stop without retrying.
      if (power === 'waking' && before?.shutdown === false) power = undefined;
      const problem = state(before, passive, power);
      const off = !passive && problem === 'shutdown';
      if (problem && problem !== 'busy' && !off) return failure(problem);
      if (problem !== 'busy') {
        const value = await read('read_stack_snapshot');
        const raw = capture.safeParse(value);
        const after = await read('get_status') as Status;
        const end = state(after, passive, power);
        if (end !== 'busy' && end !== problem) return failure(off || end === 'shutdown' ? 'device_changed' : end!);
        if (!raw.success) return failure('invalid_snapshot');
        const identity = device.safeParse(value);
        // Never attach another lock holder's or ROM's screen, objects, or
        // paper tape to this task's failure receipt.
        if (sessionID !== undefined && (!identity.success || identity.data.sessionID !== sessionID)) {
          return failure('device_changed');
        }
        if (end !== 'busy' && before.stackDepth === after.stackDepth && raw.data.reason !== 'busy') {
          let next: Sample;
          if (off) {
            const asleep = shutdown.safeParse(value);
            const paper = readPaper(raw.data.printer);
            if (!asleep.success || !paper || !identity.success || identity.data.modifiers !== 0 ||
                identity.data.inputRevision === undefined || asleep.data.shutdownIdentities.length !== after.stackDepth) {
              return failure('unverified_shutdown');
            }
            next = { paper, frame: null, objects: null, shutdownIdentities: asleep.data.shutdownIdentities };
          } else next = sample(raw.data, after.stackDepth!, expectedInput);
          if (!passive && identity.success) next.device = identity.data;
          if (passive && trackVersion) next.stamp = passiveStamp.safeParse(value).data;
          if (previous && isDeepStrictEqual(previous, next)) return decode(next);
          previous = next;
          issue = 'unstable_snapshot';
        } else previous = undefined;
      } else {
        previous = undefined;
        issue = problem;
      }
      await sleep(intervalMs, stop);
    }
  } catch {
    // Propagate cancellation. On disconnect or timeout, never reuse one stale
    // sample or piece together separate level reads.
    throwIfAborted(signal);
    return failure(timeout.aborted ? issue : 'read_failed');
  }
}
