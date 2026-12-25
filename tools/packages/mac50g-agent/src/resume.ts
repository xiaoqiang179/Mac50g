import { isDeepStrictEqual } from 'node:util';
import type { SequenceRecord } from './object-memory.js';
import type { SequenceTrial } from './sequence/dialogue.js';
import type { SequenceObservation } from './sequence/readback.js';
import type { SequenceProgress } from './sequence/ledger.js';
import { reconcileUnknownStep, sameSequenceScene } from './sequence/reconcile.js';
import { isAbortError, isTimeoutReason, RunStopped } from './abort.js';
import type { AgentParams, AgentResult } from './agent.js';
import type { Checkpoint } from './checkpoint.js';
import { createExecution } from './execution.js';
import { localAnswer } from './recap.js';
import { readBack } from './verify.js';

// 只在用户显式要求恢复、持锁且检查点匹配时调用。用原题重新验参，执行器还会逐字节核对矩阵。
export async function resumeMatrix(params: AgentParams & { checkpoint: Checkpoint }): Promise<AgentResult> {
  const { checkpoint, signal, onEvent } = params;
  const intent = checkpoint.snapshot().intent;
  const saved = checkpoint.takeContinuation();
  if (!saved) return localAnswer('没有可继续的步骤。');
  const keys: string[] = [];
  try {
    const mcp = checkpoint.wrap(params.mcp);
    const tools = await mcp.listTools(signal);
    const execution = createExecution({ ...params, intent, mcp }, tools, keys, saved);
    const plan = await execution.execute({
      id: 'resume', name: 'execute_plan', arguments: { steps: [saved.next] },
    }, 0) as { completed: { result?: string }[] };
    const evidence = await readBack(mcp, 0, onEvent, signal);
    const verdict = execution.assess(plan.completed[0]?.result ?? '', evidence);
    checkpoint.finish(verdict.verified);
    onEvent?.({ type: 'evidence', ...evidence, ...verdict });
    params.log?.write('evidence', { ...evidence, ...verdict });
    return { ...evidence, ...verdict, keys, toolCallCount: 1 };
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw new RunStopped('续算已停止，请先核对现场。', isTimeoutReason(signal?.reason) ? 'timeout' : 'cancelled', keys);
    }
    return { ...localAnswer('续算中断，请先核对现场，勿重发。'), keys, status: 'failed', toolCallCount: 1 };
  }
}

export interface SequenceTurn {
  current(): boolean;
  resume?: SequenceRecord;
  reference?: SequenceObservation;
}

export function openSequenceTurn(checkpoint: Checkpoint | undefined, trial: SequenceTrial,
    resume: boolean, intent: string): SequenceTurn | undefined {
  const current = checkpoint?.sequence.enter() ?? (() => true);
  const { task, revision, reference } = trial;
  if (resume) {
    const record = checkpoint?.sequence.latest();
    // 版本号相同仍须比对原话、输入、目标、次数和限额。旧矩阵检查点没有这些事实。
    if (!task || !record || !trial.ready || trial.readOnly || record.verified ||
        !record.progress.snapshot.device?.ownerVerified ||
        record.progress.snapshot.device.inputRevision === undefined ||
        (!record.progress.steps.length && !record.progress.uncertain) ||
        (record.progress.blocked && !record.progress.uncertain) ||
        !isDeepStrictEqual(record.trial, trial)) return;
    return { current, resume: record };
  }
  if (reference !== undefined) {
    const record = checkpoint?.sequence.latest();
    const grants = task?.permit.stack;
    if (!record?.verified || reference !== record.trial.revision || reference === revision ||
        !task || task.permit.intent !== intent || !grants?.length || trial.readOnly ||
        grants.some(g => record.progress.snapshot.identities[g.level - 1] !== g.identity)) return;
    // 只交付上轮现场。新任务不继承旧输入、生成、打印或改写权限。
    return { current, reference: record.progress.snapshot };
  }
  if (task && !trial.readOnly && task.permit.intent === intent && !checkpoint?.sequenceUsed(revision)) {
    // 本机已核准的新题生效时撤回旧写入许可，尚未发键不替换复盘记录。
    checkpoint?.sequence.discard();
  }
  return { current };
}

export function restoreSequence(record: SequenceRecord, fresh: SequenceObservation): SequenceProgress | undefined {
  const { snapshot, steps, blocked, uncertain } = record.progress;
  if (uncertain) {
    if (!reconcileUnknownStep(snapshot, fresh, uncertain.attempted, uncertain.writeID)) return;
    return { steps: [...steps, uncertain.step], snapshot: fresh, blocked: false };
  }
  if (blocked || !sameSequenceScene(snapshot, fresh)) return;
  return { steps, snapshot: fresh, blocked: false };
}
