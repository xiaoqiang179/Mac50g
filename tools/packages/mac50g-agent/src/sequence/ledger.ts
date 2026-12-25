import { isDeepStrictEqual } from 'node:util';
import { authorizeSequence, type AuthorizationState, type SequenceAuthorization } from './execute.js';
import type { PreparedSequence } from './preflight.js';
import type { SequenceObservation } from './readback.js';

export interface SequenceProgress {
  steps: PreparedSequence['steps'];
  snapshot: SequenceObservation;
  blocked: boolean;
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

/** 只供同一任务的模型补救使用。没有跨轮恢复入口，也不能从工具 JSON 重建可信进度。 */
export function createSequenceLedger(
  initial: SequenceObservation, readState: () => AuthorizationState | undefined,
): SequenceLedger {
  const origin = copySnapshot(initial);
  const state = structuredClone(readState());
  let snapshot = origin;
  let steps: SequenceProgress['steps'] = [];
  let blocked = !state?.ready || !state.revision.trim();
  let ticket: SequenceAuthorization | undefined;

  function current() {
    if (blocked) return;
    try {
      if (isDeepStrictEqual(readState(), state)) return state;
    } catch {
      // 授权来源失效与任务撤销同样处理，后续恢复同名版本也不能复用。
    }
    blocked = true;
  }

  return {
    authorization() {
      if (!current()) return;
      // 同一进度只签发一份授权。并发调用、换工具编号不能绕过一次性锁。
      if (ticket) return ticket;
      const next = authorizeSequence(snapshot, current, {
        initial: origin, steps,
        settle(confirmed, latest, stop) {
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
            // 未能生成完整执行回执，不能猜测哪些副作用尚未发生。
            blocked = true;
            throw error;
          }
        },
      };
      return ticket;
    },
    progress() {
      return { steps: structuredClone(steps), snapshot: copySnapshot(snapshot), blocked };
    },
  };
}
