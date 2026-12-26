import { isDeepStrictEqual } from 'node:util';
import { authorizeSequence, type AuthorizationState, type SequenceAuthorization, type UncertainWrite } from './execute.js';
import type { PreparedSequence } from './preflight.js';
import type { SequenceObservation } from './readback.js';
import type { SequenceStack } from './result.js';

export interface SequenceReceipt {
  step: number;
  stack: SequenceStack;
}

export interface SequenceProgress {
  steps: PreparedSequence['steps'];
  // Older records may lack intermediate reads. Never infer popped values from the final stack.
  receipts?: SequenceReceipt[];
  snapshot: SequenceObservation;
  blocked: boolean;
  uncertain?: UncertainWrite;
}

export interface SequenceLedger {
  authorization(): SequenceAuthorization | undefined;
  progress(): SequenceProgress;
}

function copySnapshot(snapshot: SequenceObservation): SequenceObservation {
  const copy = structuredClone(snapshot);
  if (copy.frame) copy.frame.pixels = Buffer.from(copy.frame.pixels);
  return copy;
}

/** Resume only from a rechecked checkpoint in this session. Ignore client history and tool JSON. */
export function createSequenceLedger(
  initial: SequenceObservation, readState: () => AuthorizationState | undefined,
  restored?: SequenceProgress,
): SequenceLedger {
  const origin = copySnapshot(initial);
  const state = structuredClone(readState());
  let snapshot = restored ? copySnapshot(restored.snapshot) : origin;
  let steps: SequenceProgress['steps'] = structuredClone(restored?.steps ?? []);
  const receipts = structuredClone(restored?.receipts ?? []);
  let uncertain: UncertainWrite | undefined;
  let blocked = !state?.ready || !state.revision.trim() || !!restored?.blocked || !!restored?.uncertain;
  let ticket: SequenceAuthorization | undefined;

  function current() {
    if (blocked) return;
    try {
      if (isDeepStrictEqual(readState(), state)) return state;
    } catch {
      // Treat invalidated authority as revocation. Reusing the same revision name cannot revive it.
    }
    blocked = true;
  }

  return {
    authorization() {
      if (!current()) return;
      // Issue one grant per progress state. Concurrent calls and new tool IDs cannot bypass single use.
      if (ticket) return ticket;
      const next = authorizeSequence(snapshot, current, {
        initial: origin, steps,
        settle(confirmed, latest, stop, attempted, stacks) {
          // Each segment starts at 1. Add the confirmed prefix for task-wide numbering and isolate records
          // from mutable external receipts.
          for (const [i, stack] of stacks.entries()) {
            receipts.push({ step: steps.length + i + 1, stack: structuredClone(stack) });
          }
          uncertain = attempted;
          steps = confirmed;
          snapshot = latest;
          blocked ||= stop;
          ticket = undefined;
        },
      });
      ticket = {
        async execute(input, runtime) {
          try {
            return await next.execute(input, runtime);
          } catch (error) {
            // Without a complete execution receipt, never guess which side effects remain pending.
            blocked = true;
            throw error;
          }
        },
      };
      return ticket;
    },
    progress() {
      return { steps: structuredClone(steps), receipts: structuredClone(receipts), snapshot: copySnapshot(snapshot), blocked,
        ...(uncertain && { uncertain: structuredClone(uncertain) }) };
    },
  };
}
