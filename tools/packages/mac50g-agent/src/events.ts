import type { status } from './language.js';
// agent 运行期间向宿主（CLI 或网页 SSE）发布的进度事件。事件只描述可观测事实，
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
