import type { status } from './language.js';
import { sequenceInputSchema, sequenceTool } from './sequence/input.js';
// 网页服务通过 SSE 转发 Agent 进度。事件只描述可观测事实，
// 与最终 AgentResult 的字段保持一致，便于前端逐步渲染工具调用、思考过程与读回证据。

export type AgentEvent =
  | ReturnType<typeof status>
  | { type: 'tool_start'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; args: Record<string, unknown>; result?: unknown; error?: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'answer_delta'; text: string }
  | {
      type: 'evidence';
      status?: import('./task-verification.js').TaskStatus;
      displayText?: string;
      stack?: { objectType?: string; text?: string; formula?: string };
      verified: boolean;
      readBack: boolean;
      mismatch: boolean;
      reason?: string;
    }
  | { type: 'cancelled'; code: 'timeout' | 'iterations' | 'cancelled'; keys: string[]; message: string; displayText?: string; stack?: { objectType?: string; text?: string } }
  | { type: 'answer_reset'; replacement?: boolean }

// 开始事件早于回复校验。与 sequenceDelivery 一样拒绝转发夹带令牌或许可的原始参数。
export function sequenceStart(id: string, input: unknown): Extract<AgentEvent, { type: 'tool_start' }> {
  const parsed = sequenceInputSchema.safeParse(input);
  return { type: 'tool_start', id, name: sequenceTool.name, args: parsed.data ?? {} };
}
