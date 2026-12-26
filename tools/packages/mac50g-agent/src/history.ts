import { paperDelta } from './sequence/paper.js';

// Retain only visible user and assistant text from client history.
// Keep key traces inside the tool loop for the current turn.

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
    // Record accepted message indexes, original lengths, and trimming
    // reasons without duplicating discarded text.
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
  // Trimming can split a turn. Messages APIs such as Claude's require a user message first.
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
  const lines = turns.map((turn) => `${turn.role === "user" ? "User" : "Assistant"}: ${turn.content}`).join("\n");
  return `Recent conversation:\n${lines}\n\nCurrent request: ${intent}`;
}

/**
 * Resume with the request and verified readback only. Hide batch IDs, permissions, goal
 * dependencies, and unsent steps.
 */
export function sequenceHistory(intent: string, progress: import('./sequence/ledger.js').SequenceProgress,
    initial: import('./sequence/readback.js').SequenceObservation) {
  const { snapshot, steps } = progress;
  const confirmed = steps.map(step => step.op);
  const prints = steps.filter(step => step.print).length;
  const context = {
    intent, confirmed, prints, originalDepth: initial.stack?.depth,
    // Recover popped intermediate values only from step readbacks. The latest
    // stack and chat history cannot reconstruct them.
    receipts: progress.receipts ?? [],
    stack: snapshot.stack, display: snapshot.frame!.display,
    printer: paperDelta(initial.paper, snapshot.paper),
  };
  const instruction = steps.length
    ? 'Resume the original task. Perform only the remaining operations. Verify the results and total prints for the whole task.'
    : 'This is a new task. Use verified objects only as requested in this turn. Do not carry over previous operations.';
  return [{ type: 'text' as const, text: instruction + '\n' + JSON.stringify(context) }, snapshot.frame!.lcd];
}
