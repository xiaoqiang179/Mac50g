import { isDeepStrictEqual } from 'node:util';
import type { Checkpoint } from './checkpoint.js';
import type { SequenceRecord } from './sequence/memory.js';
import type { SequenceTrial } from './sequence/dialogue.js';
import type { SequenceObservation } from './sequence/readback.js';
import type { SequenceProgress } from './sequence/ledger.js';
import { reconcileUnknownStep, sameSequenceScene } from './sequence/reconcile.js';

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
    // 版本号相同仍须比对原话、输入、目标、次数和限额。不能只凭版本号重用许可。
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
  const { snapshot, steps, blocked, uncertain, receipts = [] } = record.progress;
  if (uncertain) {
    if (!fresh.stack || !reconcileUnknownStep(snapshot, fresh, uncertain.attempted, uncertain.writeID)) return;
    // 只有批次及副作用均已补证，才能把这次新读回并入原任务，不能采用失联时的尝试记录。
    const receipt = { step: steps.length + 1, stack: fresh.stack };
    return { steps: [...steps, uncertain.step], receipts: structuredClone([...receipts, receipt]), snapshot: fresh, blocked: false };
  }
  if (blocked || !sameSequenceScene(snapshot, fresh)) return;
  return { steps, receipts: structuredClone(receipts), snapshot: fresh, blocked: false };
}
