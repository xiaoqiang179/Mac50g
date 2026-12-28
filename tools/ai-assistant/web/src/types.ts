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

export interface RunPayload {
  conversationId?: string
  debugLink?: boolean
  sandboxOnly?: true
  historySelection?: HistorySelection[]
  language: Language
  intent: string
  provider: ProviderName
  apiKey: string
  model?: string
  baseURL?: string
  vision?: boolean
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
}

export type HandoffAction = 'apply' | 'document'

export interface HandoffOffer {
  ticket: string
  apply: boolean
  document: boolean
}

export interface HandoffPayload {
  conversationId: string
  ticket: string
  action: HandoffAction
  language: Language
  debugLink?: boolean
}

export type ToolStatus = 'running' | 'done' | 'error'
  | 'executed' | 'partial' | 'interrupted' | 'unknown' | 'rejected'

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

export interface SandboxEvidence {
  attempt: number
  restores?: number
  restarts?: number
  newPrinterBytes?: number
  algebraicValue?: string
  evaluation?: { depth: number; body?: string }
  receipt?: string
  image?: { type: 'image'; mediaType: 'image/png'; data: string }
  printer?: { text: string; bytes: number }
  display?: { kind: string; text: string }
}

export interface Evidence {
  status?: TaskStatus
  answerDelivered?: boolean
  prints?: number
  sandbox?: SandboxEvidence
  displayText?: string
  stack?: { objectType?: string; text?: string; formula?: string }
  verified: boolean
  readBack?: boolean
  mismatch?: boolean
  completion?: 'complete' | 'partial' | 'uncertain'
  checks?: CompletionCheck[]
}

export type ActivityEntry =
  | { id: string; type: 'answer'; text: string }
  | { id: string; type: 'reasoning'; text: string; streaming: boolean }
  | { id: string; type: 'tool'; tool: ToolCallRecord }

export interface ChatMessage {
  id: string
  runId?: string
  localOnly?: boolean
  role: 'user' | 'assistant'
  text: string
  activity: ActivityEntry[]
  evidence?: Evidence
  error?: Feedback
  stopped?: Feedback
}

type SequenceConfirmation = {
  type: 'confirmation'
  id: string
  kind: 'sequence'
  handoff?: true
  intent: string
  wake?: true
  operations: string[]
  goals: string[]
  prints: string[]
} & (
  | { generations: string[]; preservedDepth: number; completedSteps?: number }
  | { generations?: never; preservedDepth?: never; completedSteps?: never }
)

export type Confirmation =
  | { type: 'confirmation'; id: string; kind?: never; depth: number; preview: string[]; expiresAt: number }
  | SequenceConfirmation

export type StreamEvent =
  | Confirmation
  | { type: 'run_started'; runId: string }
  | ({ type: 'status' } & Feedback)
  | { type: 'tool_start'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; args: Record<string, unknown>; result?: unknown
      error?: string; errorText?: Record<Language, string> }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'answer_delta'; text: string }
  | ({ type: 'evidence' } & Evidence)
  | { type: 'done'; result: Evidence & { answer: string; keys: string[]; toolCallCount: number; handoff?: HandoffOffer } }
  | ({ type: 'error' } & Feedback)
  | ({ type: 'cancelled'; displayText?: string; stack?: { objectType?: string; text?: string; formula?: string } } & Feedback)
