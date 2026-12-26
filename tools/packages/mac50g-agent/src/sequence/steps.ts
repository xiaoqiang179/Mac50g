import { randomUUID } from 'node:crypto';
import { bindTimeoutSignal, isTimeoutReason, sleep } from '../abort.js';
import { sequenceZhHans } from '../locales/sequence-zh-Hans.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { DeviceTrace } from './device-trace.js';
import { startEvidence } from './evidence.js';
import type { PreparedSequence } from './preflight.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import { checkReceipt } from './receipt.js';
import type { SequenceReply } from './result.js';
import { rejected } from './validation.js';

type Evidence = Exclude<ReturnType<typeof startEvidence>, SequenceReply>;

export interface LockedRun {
  tools: MCPToolHandle;
  trace?: DeviceTrace;
  sessionID: string;
  keys: string[];
  signal?: AbortSignal;
  current: () => boolean;
  readTimeoutMs: number;
  inputRevision?: number;
  onWrite?: (id: string) => void;
}

export function stopped(signal?: AbortSignal) {
  return isTimeoutReason(signal?.reason) ? { code: 'timeout', diagnostic: 'timedOut' as const }
    : { code: 'cancelled', diagnostic: 'cancelled' as const };
}

// On receipt loss, cancel this token's queued keys first. A read-only check
// alone cannot turn an unknown write into success.
async function inspectFailure(run: LockedRun): Promise<SequenceObservation | undefined> {
  if (run.signal?.aborted) return;
  const bound = bindTimeoutSignal(undefined, 1000);
  try {
    const result = await run.tools.callTool('cancel', { stopInput: true }, bound.signal) as
      { ok?: boolean; inputStopped?: boolean };
    if (result?.ok !== true || result.inputStopped !== true) return;
  } catch {
    return;
  } finally {
    bound.dispose();
  }
  if (!run.current()) return;
  return readSequenceSnapshot(run.tools, {
    signal: run.signal, sessionID: run.sessionID, timeoutMs: Math.min(2500, run.readTimeoutMs),
  }).catch(() => undefined);
}

export async function runSteps(plan: PreparedSequence, evidence: Evidence, run: LockedRun): Promise<SequenceReply> {
  const { tools, signal, sessionID } = run;
  const total = plan.steps.length;
  for (const step of plan.steps) {
    if (signal?.aborted || !run.current()) {
      const reason = signal?.aborted ? stopped(signal) : { code: 'stale_authority', diagnostic: 'changed' as const };
      return step.step === 1 ? rejected(total, 1, reason.code, reason.diagnostic)
        : evidence.stop(reason.code, sequenceZhHans[reason.diagnostic], false);
    }
    let inputSent: boolean | null = null;
    const trace = run.trace?.begin(step);
    // Record intended keys first. The original receipt establishes queuing
    // and two stable reads establish the effect.
    function recorded<T extends SequenceReply | undefined>(reply: T, after?: SequenceObservation): T {
      trace?.verify(reply, after);
      return reply;
    }
    try {
      // Validate the full step receipt before waiting for idle. Send one
      // request per round and keep the suffix local.
      // Generate the ID locally before sending. Reject old IDs from the model. Hosts without input counts
      // cannot reconcile lost receipts.
      const writeID = run.inputRevision === undefined ? undefined : randomUUID();
      if (writeID) run.onWrite?.(writeID);
      const raw = await tools.callTool('press_keys', {
        keys: [...step.keys], holdMs: 60, intervalMs: 180, sessionID, ...(writeID && { writeID }),
      }, signal);
      const receipt = checkReceipt(raw, step.keys);
      run.keys.push(...receipt.accepted);
      trace?.receipt(receipt);
      if (receipt.failure) {
        const { code, message, inputSent } = receipt.failure;
        const after = inputSent === false ? undefined : await inspectFailure(run);
        return recorded(evidence.stop(code, message, inputSent, after), after);
      }
      inputSent = true;
      // The final tap receipt only confirms queuing. Do not read the
      // previous frame before the key goes down.
      await sleep(80, signal);
      const after = await readSequenceSnapshot(tools, {
        sessionID, signal, timeoutMs: run.readTimeoutMs, expectedInput: step.entry?.text,
      });
      if (!run.current()) return recorded(evidence.stop('stale_authority', '任务或授权已改变，停止后续操作', true, after, true), after);
      if (!after.issue && run.inputRevision !== undefined) {
        run.inputRevision += step.keys.length;
        if (after.device?.inputRevision !== run.inputRevision || after.device.lastWriteID !== writeID) {
          return recorded(evidence.stop('input_changed', '按键批次或实际输入次数不符，已停止。', true, after, true), after);
        }
      }
      if (!after.issue && after.device?.modifiers !== (step.entry?.modifiers ?? 0)) {
        return recorded(evidence.stop('modifier_pending', '修饰键状态与预期不符，已停止后续操作', true, after), after);
      }
      const reply = recorded(evidence.record(after), after);
      if (reply) return reply;
    } catch {
      const reason = signal?.aborted ? stopped(signal) : inputSent
        ? { code: 'read_failed', message: '已接收按键，无法确认执行结果，勿重发' }
        : { code: 'receipt_lost', message: '按键回执丢失，无法确认写入，勿重发' };
      const after = await inspectFailure(run);
      return recorded(evidence.stop(reason.code, 'diagnostic' in reason ? sequenceZhHans[reason.diagnostic] : reason.message, inputSent, after, true), after);
    }
  }
  throw Error('序列结束时缺少最终证据');
}
