import { randomUUID } from 'node:crypto';
import { bindTimeoutSignal, isTimeoutReason, sleep } from '../abort.js';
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
  return isTimeoutReason(signal?.reason) ? { code: 'timeout', message: '任务已超时' }
    : { code: 'cancelled', message: '任务已取消' };
}

// 回执丢失时按键可能还在排队，先撤销本令牌的余键。只读复核不能把未知写入提升为成功。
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
      const reason = signal?.aborted ? stopped(signal) : { code: 'stale_authority', message: '任务或授权已改变' };
      return step.step === 1 ? rejected(total, 1, reason.code, reason.message)
        : evidence.stop(reason.code, reason.message, false);
    }
    let inputSent: boolean | null = null;
    const trace = run.trace?.begin(step);
    // 首次尝试只记录计划发出的键。是否入队及最终效果分别由原回执与稳定双读决定。
    function recorded<T extends SequenceReply | undefined>(reply: T, after?: SequenceObservation): T {
      trace?.verify(reply, after);
      return reply;
    }
    try {
      // 先校验整步回执，再等设备排空。每轮只发一个请求，后缀始终留在本机。
      // 标识由本机在发键前生成，不接受模型提供的旧编号。旧宿主没有输入计数，不能补证。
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
      // 最后一个 tap 的回执只表示已入队，不能在按下之前误用上一帧。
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
      return recorded(evidence.stop(reason.code, reason.message, inputSent, after, true), after);
    }
  }
  throw Error('序列结束时缺少最终证据');
}
