import type { TaskAction } from './task-review.js'
import type { Feedback, Language } from './i18n.js'

// Event and state types shared by the client and the backend SSE stream.

export type ProviderName = 'claude' | 'openai' | 'deepseek'

declare global {
  interface Window {
    mac50gShowRun?: (runId: string) => void
  }
}

export interface HistorySelection {
  index: number
  role: 'user' | 'assistant'
  status: 'kept' | 'stopped' | 'empty' | 'error'
  chars: number
}

export interface InferenceOptions {
  protocol?: 'responses' | 'chat' | 'messages'
  reasoningEffort?: 'low' | 'medium' | 'high'
  stream?: boolean
  vision?: boolean
  maxOutputTokens?: number
}

export interface TaskBudget {
  maxCalls?: number
  maxTokens?: number
  timeoutMs?: number
}

export interface RunPayload extends InferenceOptions {
  budget?: TaskBudget
  conversationId?: string
  debugLink?: boolean
  historySelection?: HistorySelection[]
  shareHistory?: boolean
  language: Language
  intent: string
  provider: ProviderName
  apiKey: string
  model?: string
  baseURL?: string
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
}

export type ToolStatus = 'running' | 'done' | 'error'
  | 'executed' | 'partial' | 'interrupted' | 'unknown' | 'rejected'
  | 'readback' | 'waiting' | 'notSent' | 'unfinished' | 'returned'

export interface ToolCallRecord {
  id: string
  name: string
  readonly title: string
  readonly detail: string
  error?: string
  errorText?: Record<Language, string>
  result?: unknown
  status: ToolStatus
}

export type TaskStatus = 'answered' | 'verified' | 'readback' | 'insufficient' | 'mismatch' | 'pending' | 'failed'
  | 'partial' | 'unknown' | 'rejected' | 'awaiting_confirmation'

export interface CompletionCheck {
  requirement: string
  status: 'met' | 'missing' | 'uncertain'
  evidence: string[]
  finding: string
}

export interface Evidence {
  status?: TaskStatus
  answerDelivered?: boolean
  prints?: number
  sandbox?: unknown
  displayText?: string
  stack?: { objectType?: string; text?: string; formula?: string }
  verified: boolean
  readBack?: boolean
  mismatch?: boolean
  completion?: 'complete' | 'partial' | 'uncertain'
  checks?: CompletionCheck[]
}

export type ActivityEntry =
  | { id: string; type: 'reasoning'; text: string; streaming: boolean }
  | { id: string; type: 'answer'; text: string }
  | { id: string; type: 'tool'; tool: ToolCallRecord }

export interface ChatMessage {
  id: string
  runId?: string
  localOnly?: boolean
  role: 'user' | 'assistant'
  text: string
  activity: ActivityEntry[]
  progress?: TaskProgress
  evidence?: Evidence
  error?: Feedback
  stopped?: Feedback
}

type SequenceConfirmation = {
  type: 'confirmation'
  id: string
  kind: 'sequence'
  intent: string
  wake?: true
  operations: string[]
  goals: string[]
  prints: string[]
} & (
  | { generations: string[]; preservedDepth: number; completedSteps?: number }
  | { generations?: never; preservedDepth?: never; completedSteps?: never }
)

export interface TaskProgress {
  completed: string[]
  current: string
  pending: string[]
  waiting?: string
}

export type Confirmation =
  | { type: 'confirmation'; kind: 'budget'; id: string; reason: 'calls' | 'tokens' | 'time'
      calls: number; tokens: number; tokensUnknown?: boolean; elapsedMs: number }
  | { type: 'confirmation'; id: string; kind: 'task'; intent: string; scope: string; highImpact: boolean; actions?: TaskAction[] }
  | { type: 'confirmation'; id: string; kind?: never; depth: number; preview: string[]; expiresAt: number }
  | SequenceConfirmation

export type StreamEvent =
  | Confirmation
  | ({ type: 'progress' } & TaskProgress)
  | { type: 'run_started'; runId: string }
  | ({ type: 'status' } & Feedback)
  | { type: 'tool_start'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; args: Record<string, unknown>; result?: unknown
      error?: string; errorText?: Record<Language, string> }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'answer_delta'; text: string }
  | ({ type: 'evidence' } & Evidence)
  | { type: 'done'; result: Evidence & { answer: string; keys: string[]; toolCallCount: number } }
  | ({ type: 'error' } & Feedback)
  | ({ type: 'cancelled'; displayText?: string; stack?: { objectType?: string; text?: string; formula?: string } } & Feedback)
