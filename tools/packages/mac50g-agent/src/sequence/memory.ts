export interface SequenceRecord {
  trial: import('./dialogue.js').SequenceTrial;
  initial: import('./readback.js').SequenceObservation;
  progress: import('./ledger.js').SequenceProgress;
  verified: boolean;
}

// Keep only the latest device task per conversation. Object identities, the
// raw roll, and permissions stay on the host.
export function createSequenceMemory() {
  let saved: SequenceRecord | undefined;
  let epoch = 0;
  return {
    enter() {
      // Invalidate prior turns before retrieval and the first await. Late model
      // replies must never write or update progress.
      const turn = ++epoch;
      return () => turn === epoch;
    },
    discard() { saved = undefined; },
    cancel() { epoch++; saved = undefined; },
    save(record: SequenceRecord) {
      saved = structuredClone(record);
    },
    latest: () => saved && structuredClone(saved),
    verify(revision: string) {
      if (saved?.trial.revision === revision && !saved.progress.blocked) saved.verified = true;
    },
  };
}
