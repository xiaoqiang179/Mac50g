import type { LocalizedText, status } from './language.js';
import { sequenceInputSchema, sequenceTool } from './sequence/input.js';
// The web service streams observable progress over SSE. Match AgentResult fields
// so the UI can render tool calls, reasoning status, and readbacks as they arrive.

export type AgentEvent =
  | { type: 'progress'; completed: string[]; current: string; pending: string[]; waiting?: string }
  | ReturnType<typeof status>
  | { type: 'tool_start'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; args: Record<string, unknown>;
      result?: unknown; error?: string; errorText?: LocalizedText }
  | (Pick<import('./agent.js').AgentResult, 'answerDelivered' | 'values' | 'prints'> & {
      type: 'evidence';
      sandbox?: import('./sandbox/receipt.js').SandboxEvidence;
      status?: import('./task-verification.js').TaskStatus;
      displayText?: string;
      stack?: { objectType?: string; text?: string; formula?: string };
      verified: boolean;
      readBack: boolean;
      mismatch: boolean;
      reason?: string;
    })
  | { type: 'cancelled'; code: 'timeout' | 'iterations' | 'cancelled'; keys: string[]; message: string; displayText?: string; stack?: { objectType?: string; text?: string } }

// Start events precede response validation. As in sequenceDelivery, reject
// raw arguments carrying tokens or permissions.
export function sequenceStart(id: string, input: unknown): Extract<AgentEvent, { type: 'tool_start' }> {
  const parsed = sequenceInputSchema.safeParse(input);
  return { type: 'tool_start', id, name: sequenceTool.name, args: parsed.data ?? {} };
}
