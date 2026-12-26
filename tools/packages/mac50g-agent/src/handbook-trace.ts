import type { ConversationLog } from './conversation-log.js';
import type { HandbookContext } from './handbook-content.js';

export function traceHandbook(log: ConversationLog | undefined, context: HandbookContext, query: string) {
  if (!log?.trace) return;
  try {
    const { summary, selection, parts } = context;
    // Keep the original order when per-block sources are missing. Never
    // guess which image goes with a passage.
    log.write('manual_context', structuredClone({
      phase: 'manual', id: 'original-handbook', query, ...summary, ...(selection ?? { parts }),
    }));
  } catch { /* Debugging must never change or block delivery. */ }
}
