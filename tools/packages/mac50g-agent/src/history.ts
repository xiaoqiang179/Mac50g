// 多轮上下文只保留用户和助手的可见文本。按键轨迹留在当轮工具循环里，不带进下一轮。

export interface TranscriptTurn {
  role: "user" | "assistant";
  content: string;
}

const DEFAULT_LIMITS = { maxTurns: 8, maxTurnChars: 2_000, maxChars: 8_000 };

export function boundTranscript(
  input: unknown,
  limits: { maxTurns?: number; maxTurnChars?: number; maxChars?: number } = {},
): TranscriptTurn[] {
  const maxTurns = limits.maxTurns ?? DEFAULT_LIMITS.maxTurns;
  const maxTurnChars = limits.maxTurnChars ?? DEFAULT_LIMITS.maxTurnChars;
  const maxChars = limits.maxChars ?? DEFAULT_LIMITS.maxChars;
  if (!Array.isArray(input)) return [];
  const turns: TranscriptTurn[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const record = item as { role?: unknown; content?: unknown };
    if (record.role !== "user" && record.role !== "assistant") continue;
    if (typeof record.content !== "string") continue;
    const content = record.content.trim().slice(0, maxTurnChars);
    if (!content) continue;
    turns.push({ role: record.role, content });
  }
  const kept = turns.slice(-maxTurns);
  while (kept.reduce((sum, turn) => sum + turn.content.length, 0) > maxChars && kept.length > 1) {
    kept.shift();
  }
  // 裁剪可能从半轮开始；Claude 等 Messages 接口要求历史以用户消息开头。
  while (kept[0]?.role === "assistant") {
    kept.shift();
  }
  if (kept[0] && kept[0].content.length > maxChars) {
    kept[0] = { ...kept[0], content: kept[0].content.slice(-maxChars) };
  }
  return kept;
}

export function transcriptMessages(turns: readonly TranscriptTurn[]): Array<
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: [] }
> {
  return turns.map((turn) => turn.role === "user"
    ? { role: "user", content: turn.content }
    : { role: "assistant", content: turn.content, toolCalls: [] });
}

export function routeUserContent(intent: string, turns: readonly TranscriptTurn[]): string {
  if (!turns.length) return intent;
  const lines = turns.map((turn) => `${turn.role === "user" ? "用户" : "助手"}：${turn.content}`).join("\n");
  return `最近对话：\n${lines}\n\n本轮请求：${intent}`;
}
