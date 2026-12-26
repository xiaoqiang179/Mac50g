import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { bindTimeoutSignal } from '../abort.js';
import { sequenceEn } from '../locales/sequence-en.js';
import { CalculatorSession } from '../calculator-session.js';
import { DEFAULT_TIMEOUT_MS, lockTtlMs, MAX_LOCK_TTL_MS } from '../limits.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { DeviceTrace } from './device-trace.js';
import { startEvidence } from './evidence.js';
import { MAX_SEQUENCE_STEPS } from './input.js';
import type { SequenceAuthority, ValueRef } from './permissions.js';
import { preflightSequence, type PreparedSequence, type SequenceScene } from './preflight.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import type { SequenceReply, SequenceStack } from './result.js';
import { runSteps, stopped } from './steps.js';
import { describeScene, observeStage } from './trace.js';
import { parseSequence, rebaseRejection, rejected } from './validation.js';

export interface AuthorizationState {
  revision: string;
  permit: SequenceAuthority;
  ready: boolean;
  cas?: SequenceScene['cas'];
}

export interface SequenceRuntime {
  mcp: MCPToolHandle;
  trace?: DeviceTrace;
  keys: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
  readTimeoutMs?: number;
}

export interface SequenceAuthorization {
  execute(input: unknown, runtime: SequenceRuntime): Promise<SequenceReply>;
}

export interface UncertainWrite {
  writeID: string;
  attempted: PreparedSequence;
  step: PreparedSequence['steps'][number];
}

interface Continuation {
  initial: SequenceObservation;
  steps: PreparedSequence['steps'];
  settle(steps: PreparedSequence['steps'], snapshot: SequenceObservation, blocked: boolean,
    uncertain: UncertainWrite | undefined, stacks: SequenceStack[]): void;
}

// Reject competing in-process calls before a queued proposal can become
// stale. The host lock arbitrates across processes.
const running = new Set<string>();

export function sceneFrom(before: SequenceObservation, state: Pick<AuthorizationState, 'ready' | 'cas'>): SequenceScene | undefined {
  const { device, frame, stack } = before;
  if (before.issue || !device?.ownerVerified || !device.sessionID || device.modifiers !== 0 ||
      !frame?.main || !frame.display || !stack || !before.paper) return;
  return {
    model: device.model, rom: device.rom, ready: state.ready, cas: state.cas,
    header: frame.display.text.split('\n')[0], stack, identities: before.identities,
    screenIdentity: createHash('sha256').update(frame.pixels).digest('hex'),
  };
}

async function locked(plan: PreparedSequence, before: SequenceObservation, current: () => boolean,
    session: CalculatorSession, runtime: SequenceRuntime, timeout: number,
    confirmed: (snapshot: SequenceObservation) => void, onWrite: (id: string) => void): Promise<SequenceReply> {
  const { signal, keys, readTimeoutMs = 10_000 } = runtime;
  const trace = runtime.trace?.events;
  const total = plan.steps.length;
  try {
    await observeStage(trace, 'write_lock', () => session.lock(lockTtlMs(timeout), signal));
  } catch {
    const cause = signal?.aborted ? stopped(signal) : { code: 'lock_failed', diagnostic: 'lockFailed' as const };
    return rejected(total, null, cause.code, cause.diagnostic);
  }
  const tools = session.tools;
  const sessionID = before.device!.sessionID;
  const fresh = await observeStage(trace, 'recheck_read', () =>
    readSequenceSnapshot(tools, { sessionID, signal, timeoutMs: readTimeoutMs }), describeScene)
    .catch(() => undefined);
  if (signal?.aborted) {
    const cause = stopped(signal);
    return rejected(total, null, cause.code, cause.diagnostic);
  }
  // Keep the lock free during inference. Replacing paper or reloading the same ROM invalidates approval
  // even with an unchanged stack and LCD.
  if (!fresh || fresh.issue || !isDeepStrictEqual(before.device, fresh.device) ||
      !isDeepStrictEqual(before.paper, fresh.paper)) {
    trace?.write('sequence_stage', 'recheck', 'rejected', {
      error: { code: fresh?.issue ?? 'stale_snapshot' }, inputSent: false,
      deviceChanged: fresh?.device ? !isDeepStrictEqual(before.device, fresh.device) : null,
      paperChanged: fresh?.paper ? !isDeepStrictEqual(before.paper, fresh.paper) : null,
    });
    return rejected(total, null, fresh?.issue ?? 'stale_snapshot', 'staleSnapshot');
  }
  const evidence = startEvidence(plan, fresh, confirmed);
  trace?.check('recheck', evidence);
  if ('result' in evidence) return evidence;
  if (runtime.trace) runtime.trace.previous = fresh;
  return runSteps(plan, evidence, { tools, sessionID, signal, keys, current, readTimeoutMs, trace: runtime.trace,
    inputRevision: before.device!.inputRevision, onWrite });
}

function suffix(full: PreparedSequence, offset: number, scene: SequenceScene): PreparedSequence {
  if (!offset) return full;
  // Bind identity only through references from the same preflight. Independent results with equal values
  // may be different objects.
  const prior = new Map<ValueRef, ValueRef>();
  full.steps[offset - 1].expected.forEach((ref, i) => prior.set(ref, { level: i + 1 }));
  const steps = full.steps.slice(offset).map(s => ({
    ...s, step: s.step - offset, expected: s.expected.map(ref => prior.get(ref) ?? ref),
    actions: s.actions.map(action => ({ ...action, firstStep: action.firstStep - offset })),
  }));
  const { header, stack, identities, screenIdentity } = scene;
  return { steps, keyCount: steps.reduce((n, s) => n + s.keys.length, 0),
    baseline: { header, stack, identities, screenIdentity } };
}

/**
 * Bind one revocable local grant to a trusted snapshot. Never take revision or limits from
 * model arguments.
 */
export function authorizeSequence(
  observation: SequenceObservation, readState: () => AuthorizationState | undefined,
  continuation?: Continuation,
): SequenceAuthorization {
  const before = structuredClone(observation);
  const state = structuredClone(readState());
  let used = false;
  function current() {
    try {
      return !!state?.revision.trim() && state.ready === true && isDeepStrictEqual(readState(), state);
    } catch { return false; }
  }

  return {
    async execute(input, runtime) {
      const parsed = parseSequence(input);
      if ('result' in parsed) return parsed;
      const total = parsed.steps.length;
      if (used || !state || !current()) {
        return rejected(total, null, 'stale_authority', 'staleApproval');
      }
      const scene = sceneFrom(before, state);
      const origin = continuation ? sceneFrom(continuation.initial, state) : scene;
      if (!scene || !origin) return rejected(total, null, 'invalid_baseline', 'noSnapshot');
      // Repeat static checks from the original state so recovery obeys the same entry, key, random
      // generation, and printing limits.
      // Execute only the new suffix and report errors relative to this submission.
      const prefix = continuation?.steps ?? [];
      const offset = prefix.length;
      if (offset + total > MAX_SEQUENCE_STEPS) {
        return rejected(total, null, 'step_budget', 'stepLimit');
      }
      const full = preflightSequence({ steps: [...prefix.map(s => s.op), ...parsed.steps] }, state.permit, origin);
      const trace = runtime.trace?.events;
      if ('result' in full) {
        if (full.result.status !== 'rejected') return full;
        const failure = rebaseRejection(full, total, offset);
        trace?.check('preflight', failure, { confirmedPrefix: offset });
        return failure;
      }
      const plan = suffix(full, offset, scene);
      trace?.write('sequence_stage', 'preflight', 'ok', {
        confirmedPrefix: offset, keyCount: plan.keyCount,
        projected: plan.steps.map(s => ({ step: s.step, keys: s.keys, levels: s.checks,
          print: s.print?.kind, generation: s.generation })),
      });
      // A step has one snapshot. Combining actions could consume an incorrect
      // object before its origin can be checked.
      // Report the step to fix before any input. Leave the model's steps intact.
      const packed = plan.steps.find(s => s.actions.length > 1 || (s.actions.length && s.pending));
      if (packed) return rejected(total, packed.step, 'packed_actions', 'packedSteps');
      const checked = startEvidence(plan, before);
      trace?.check('evidence_budget', checked);
      if ('result' in checked) return checked;
      const sessionID = before.device!.sessionID;
      if (running.has(sessionID)) return rejected(total, null, 'device_busy', 'deviceBusy');
      if (runtime.signal?.aborted) {
        const cause = stopped(runtime.signal);
        return rejected(total, null, cause.code, cause.diagnostic);
      }

      // Claim the grant before the first await. Any uncertainty, including a lost lock acknowledgment,
      // blocks automatic replay.
      used = true;
      running.add(sessionID);
      const session = new CalculatorSession(runtime.mcp, { stopInputOnRelease: true });
      const timeout = Math.min(runtime.timeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_LOCK_TTL_MS);
      const bound = bindTimeoutSignal(runtime.signal, timeout);
      let reply: SequenceReply;
      let released;
      let latest = before, previous = before, writeID: string | undefined;
      try {
        reply = await locked(plan, before, current, session, { ...runtime, signal: bound.signal }, timeout,
          snapshot => { previous = latest; latest = snapshot; }, id => { writeID = id; });
      } finally {
        bound.dispose();
        try {
          released = await observeStage(trace, 'write_unlock', () => session.release(), result =>
            result?.unlocked ? { status: 'ok', ...result } :
              { status: result ? 'unknown' : 'skipped', ...(result && { error: { code: 'unlock_unknown' } }) });
        }
        finally { running.delete(sessionID); }
      }
      if (released && !released.unlocked && reply.result.status === 'completed') {
        // The state was saved but release is unconfirmed. Block immediate writes on the next turn.
        latest = previous;
        reply = { diagnostic: 'unlockUnknown', lcd: reply.lcd, result: {
          ...reply.result, status: 'unknown', executed: total - 1,
          error: { step: total, inputSent: true, code: 'release_unknown',
            message: sequenceEn.unlockUnknown },
        } };
      }
      if (continuation) {
        const { result } = reply;
        const end = offset + result.executed;
        let uncertain: UncertainWrite | undefined;
        // Save only the single uncertain step. Rebuild level references from the
        // last trusted stack and omit unsent steps.
        if (result.status === 'unknown' && writeID && result.error.step === result.executed + 1 &&
            ['receipt_lost', 'read_failed', 'release_unknown', 'cancelled', 'timeout'].includes(result.error.code)) {
          const base = sceneFrom(latest, state);
          if (base && full.steps[end]) {
            const local = suffix(full, end, base);
            const [step] = local.steps;
            uncertain = { writeID, step: full.steps[end],
              attempted: { ...local, steps: [step], keyCount: step.keys.length } };
          }
        }
        // Even failed steps can yield a stack, especially after a lost unlock receipt. Only readbacks
        // within executed support an answer.
        const stacks = result.steps.slice(0, result.executed).map(({ stack }) => {
          if (!stack) throw Error('A confirmed step is missing its full stack');
          return stack;
        });
        continuation.settle(full.steps.slice(0, end), latest, result.status !== 'completed', uncertain, stacks);
      }
      return reply;
    },
  };
}
