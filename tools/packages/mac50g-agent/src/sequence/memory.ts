export interface SequenceRecord {
  trial: import('./dialogue.js').SequenceTrial;
  initial: import('./readback.js').SequenceObservation;
  progress: import('./ledger.js').SequenceProgress;
  verified: boolean;
}

// 每个对话只保留最近一次设备任务。回执的对象身份、原始纸卷与许可永不导出到客户端。
export function createSequenceMemory() {
  let saved: SequenceRecord | undefined;
  let epoch = 0;
  return {
    enter() {
      // 必须早于检索和第一次 await。另一轮开始后，迟到的模型响应不能再写入或更新进度。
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
