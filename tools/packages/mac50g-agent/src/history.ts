import { paperDelta } from './sequence/paper.js';

// 客户端多轮上下文只保留用户和助手的可见文本。
// 按键轨迹留在当轮工具循环里，不带进下一轮。

export interface TranscriptTurn {
  role: "user" | "assistant";
  content: string;
}

const DEFAULT_LIMITS = {
  maxTurns: 8,
  maxTurnChars: 2_000,
  maxChars: 8_000,
};

export interface HistoryDecision {
  index: number;
  role: TranscriptTurn['role'];
  chars: number;
  keptChars: number;
  reason: 'kept' | 'message_limit' | 'turn_limit' | 'total_limit' | 'leading_assistant';
}

export function boundTranscript(
  input: unknown,
  limits: {
    maxTurns?: number;
    maxTurnChars?: number;
    maxChars?: number;
  } = {},
  decisions?: HistoryDecision[],
): TranscriptTurn[] {
  const maxTurns = limits.maxTurns ?? DEFAULT_LIMITS.maxTurns;
  const maxTurnChars = limits.maxTurnChars ?? DEFAULT_LIMITS.maxTurnChars;
  const maxChars = limits.maxChars ?? DEFAULT_LIMITS.maxChars;
  if (!Array.isArray(input)) return [];
  const turns: TranscriptTurn[] = [];
  for (const [index, item] of input.entries()) {
    if (!item || typeof item !== "object") continue;
    const record = item as { role?: unknown; content?: unknown };
    if (record.role !== "user" && record.role !== "assistant") continue;
    if (typeof record.content !== "string") continue;
    const content = record.content.trim().slice(0, maxTurnChars);
    if (!content) continue;
    // 只记录已接受消息的序号、原长及裁剪原因，被丢弃的正文不另存一份。
    decisions?.push({ index, role: record.role, chars: record.content.length, keptChars: content.length,
      reason: record.content.trim().length > maxTurnChars ? 'message_limit' : 'kept' });
    turns.push({ role: record.role, content });
  }
  const kept = turns.slice(-maxTurns);
  let first = turns.length - kept.length;
  function dropped(index: number, reason: HistoryDecision['reason']) {
    if (decisions?.[index]) Object.assign(decisions[index], { keptChars: 0, reason });
  }
  if (decisions) for (let index = 0; index < first; index++) dropped(index, 'turn_limit');
  while (kept.reduce((sum, turn) => sum + turn.content.length, 0) > maxChars && kept.length > 1) {
    dropped(first++, 'total_limit');
    kept.shift();
  }
  // 裁剪可能从半轮开始；Claude 等 Messages 接口要求历史以用户消息开头。
  while (kept[0]?.role === "assistant") {
    dropped(first++, 'leading_assistant');
    kept.shift();
  }
  if (kept[0] && kept[0].content.length > maxChars) {
    kept[0] = { ...kept[0], content: kept[0].content.slice(-maxChars) };
    if (decisions?.[first]) Object.assign(decisions[first], { keptChars: kept[0].content.length, reason: 'total_limit' });
  }
  return kept;
}

export function routeUserContent(intent: string, turns: readonly TranscriptTurn[]): string {
  if (!turns.length) return intent;
  const lines = turns.map((turn) => `${turn.role === "user" ? "用户" : "助手"}：${turn.content}`).join("\n");
  return `最近对话：\n${lines}\n\n本轮请求：${intent}`;
}

/** 续做只给原题和已核实的读回。不能泄露批次标识、许可、目标依赖或未发出的步骤。 */
export function sequenceHistory(intent: string, progress: import('./sequence/ledger.js').SequenceProgress,
    initial: import('./sequence/readback.js').SequenceObservation) {
  const { snapshot, steps } = progress;
  const confirmed = steps.map(step => step.op);
  const prints = steps.filter(step => step.print).length;
  const context = {
    intent, confirmed, prints, originalDepth: initial.stack?.depth,
    // 已出栈的中间值只能取自逐步读回，不能靠最新栈或聊天记录重建。
    receipts: progress.receipts ?? [],
    stack: snapshot.stack, display: snapshot.frame!.display,
    printer: paperDelta(initial.paper, snapshot.paper),
  };
  const instruction = steps.length ? '继续原任务，仅补还缺的操作，按整题核对结果和打印总数。'
    : '这是新任务。仅按本轮原话引用已核实的对象，不沿用上轮操作。';
  return [{ type: 'text' as const, text: instruction + '\n' + JSON.stringify(context) }, snapshot.frame!.lcd];
}
