import { localText, type Language } from './language.js';
import type { AgentResult } from './agent.js';
import type { Checkpoint } from './checkpoint.js';

export function localAnswer(answer: string): AgentResult {
  return { answer, verified: false, readBack: false, mismatch: false, keys: [], toolCallCount: 0 };
}

// Recaps ignore client-supplied history and never acquire the calculator's write lock.
export function recap(checkpoint?: Checkpoint, language?: Language) {
  const task = checkpoint?.snapshot();
  const text = localText(language).recap;
  if (!task?.writes.length) return { available: false, answer: text.empty };
  const lines = task.writes.map((write, i) => {
    const keys = write.accepted.join(' ');
    const note = write.stack ? text.top(write.stack) : write.displayText?.split('\n').slice(-2).join(' ');
    return [String(i + 1) + '. ' + text.state[write.state], keys || text.noKeys, note,
      write.error && text[write.error]].filter(Boolean).join(' ');
  });
  return { available: true, answer: [text.title(task.intent), ...lines, text.end].join('\n\n') };
}
