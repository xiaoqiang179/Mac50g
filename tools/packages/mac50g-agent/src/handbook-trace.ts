import type { ConversationLog } from './conversation-log.js';
import type { HandbookContext } from './handbook-content.js';

export function traceHandbook(log: ConversationLog | undefined, context: HandbookContext, query: string) {
  if (!log?.trace) return;
  try {
    const { summary, selection, parts } = context;
    // 缺少逐块来源时保持原顺序，不能猜测图片与原文的映射。
    log.write('manual_context', structuredClone({
      phase: 'manual', id: 'original-handbook', query, ...summary, ...(selection ?? { parts }),
    }));
  } catch { /* 调试器不可修改或阻止本轮资料交付。 */ }
}
