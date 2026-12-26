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
  // 旧记录可能没有中间读回，不能用终栈倒推已出栈的值。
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

/** 恢复起点必须来自本会话复核后的检查点，不接受客户端历史或工具 JSON。 */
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
        settle(confirmed, latest, stop, attempted, stacks) {
          // 工具每段从 1 编号。按已确认前缀换算整题序号，并与外部可变回执隔离。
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
            // 未能生成完整执行回执，不能猜测哪些副作用尚未发生。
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
