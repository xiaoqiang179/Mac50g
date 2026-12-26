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
    // Even matching revisions require matching wording, inputs, goals,
    // counts, and limits before reusing permissions.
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
    // Pass only the previous state. The new task inherits no input,
    // generation, printing, or overwrite permissions.
    return { current, reference: record.progress.snapshot };
  }
  if (task && !trial.readOnly && task.permit.intent === intent && !checkpoint?.sequenceUsed(revision)) {
    // Revoke old write access when a new task is approved locally. Keep
    // the recap until the first key is sent.
    checkpoint?.sequence.discard();
  }
  return { current };
}

export function restoreSequence(record: SequenceRecord, fresh: SequenceObservation): SequenceProgress | undefined {
  const { snapshot, steps, blocked, uncertain, receipts = [] } = record.progress;
  if (uncertain) {
    if (!fresh.stack || !reconcileUnknownStep(snapshot, fresh, uncertain.attempted, uncertain.writeID)) return;
    // Merge fresh readback only after confirming the batch and its effects. Discard
    // the unconfirmed attempt from the disconnect.
    const receipt = { step: steps.length + 1, stack: fresh.stack };
    return { steps: [...steps, uncertain.step], receipts: structuredClone([...receipts, receipt]), snapshot: fresh, blocked: false };
  }
  if (blocked || !sameSequenceScene(snapshot, fresh)) return;
  return { steps, receipts: structuredClone(receipts), snapshot: fresh, blocked: false };
}
