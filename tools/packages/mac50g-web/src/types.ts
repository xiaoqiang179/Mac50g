// 前端与后端 SSE 流之间共享的事件/状态类型。

export type ProviderName = 'claude' | 'openai' | 'deepseek'

export interface RunPayload {
  intent: string
  provider: ProviderName
  apiKey: string
  model?: string
  baseURL?: string
  thinking?: boolean
}

export type ToolStatus = 'running' | 'done' | 'error'

export interface ToolCallRecord {
  id: string
  name: string
  title: string
  detail: string
  args: Record<string, unknown>
  status: ToolStatus
}

export interface Evidence {
  displayText?: string
  stack?: { objectType?: string; text?: string }
  verified: boolean
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  reasoning: string
  tools: ToolCallRecord[]
  evidence?: Evidence
  error?: string
}

export type StreamEvent =
  | { type: 'status'; message: string }
  | { type: 'tool_start'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; args: Record<string, unknown>; result?: unknown; error?: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'answer_delta'; text: string }
  | { type: 'evidence'; displayText?: string; stack?: { objectType?: string; text?: string }; verified: boolean }
  | { type: 'done'; result: { answer: string; keys: string[]; displayText?: string; stack?: { objectType?: string; text?: string }; verified: boolean; toolCallCount: number } }
  | { type: 'error'; message: string }
