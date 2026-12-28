import type { Confirmation, InferenceOptions, ProviderName, RunPayload, StreamEvent, TaskBudget } from './types.js'
import type { Language } from './i18n.js'
import { validActions } from './task-review.js'

export type ApprovalMode = 'manual' | 'automatic'

declare global {
  interface Window {
    readonly mac50gWindowToken?: string
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Keep the window credential out of URLs, request bodies, provider traffic and persistent settings.
export function clientHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'X-Mac50g-Client': 'assistant', 'content-type': 'application/json' }
  if (typeof window !== 'undefined' && window.top === window && window.location?.protocol === 'http:'
    && window.location.hostname === '127.0.0.1' && window.mac50gWindowToken && uuid.test(window.mac50gWindowToken))
    headers['X-Mac50g-Window'] = window.mac50gWindowToken
  return headers
}

function textRows(value: unknown, limit: number): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every(row => typeof row === 'string' && row.trim())
}

// Unknown, partial and mixed proposals must not be forwarded to any approval path.
export function validConfirmation(value: unknown): value is Confirmation {
  if (!value || typeof value !== 'object') return false
  const event = value as Record<string, unknown>
  if (event.type !== 'confirmation' || typeof event.id !== 'string' || !event.id.trim()) return false
  const only = (...fields: string[]) => Object.keys(event).every(k => k === 'type' || k === 'id' || fields.includes(k))
  if (event.kind === 'budget') {
    const { reason, calls, tokens, elapsedMs } = event
    return only('kind', 'reason', 'calls', 'tokens', 'tokensUnknown', 'elapsedMs')
      && (event.tokensUnknown === undefined || typeof event.tokensUnknown === 'boolean')
      && (reason === 'calls' || reason === 'time' || reason === 'tokens')
      && [calls, tokens].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)
      && typeof elapsedMs === 'number' && Number.isFinite(elapsedMs) && elapsedMs >= 0
  }
  if (event.kind === 'task') {
    return only('kind', 'intent', 'scope', 'highImpact', 'actions') && typeof event.intent === 'string' && !!event.intent.trim()
      && typeof event.scope === 'string' && !!event.scope.trim() && typeof event.highImpact === 'boolean'
      && (!('actions' in event) || (event.highImpact && validActions(event.actions)))
  }
  // Older hosts still require explicit validation of their complete sequence card.
  if (event.kind === 'sequence') {
    const { intent, operations, goals, prints, generations, preservedDepth, completedSteps } = event
    // Include power-on explicitly in the same approval. It costs no step and older proposals omit the field.
    if (!only('kind', 'intent', 'wake', 'operations', 'goals', 'prints', 'generations', 'preservedDepth', 'completedSteps')
        || ('wake' in event && event.wake !== true)
        || typeof intent !== 'string' || !intent.trim() || intent.length > 8000
        || !textRows(operations, 24) || operations.length === 0
        || !textRows(goals, 256) || !textRows(prints, operations.length)) return false
    // A follow-up can just remove temporary results already printed. Earlier copies do not count as new prints.
    if (!('completedSteps' in event) && goals.length + prints.length === 0) return false
    // Follow-ups require fresh approval and share the task step limit. Power-on is invalid after input has begun.
    if ('completedSteps' in event && ('wake' in event || typeof completedSteps !== 'number'
        || !Number.isSafeInteger(completedSteps) || completedSteps < 1 || completedSteps + operations.length > 24)) return false
    const rows = [...operations, ...goals, ...prints]
    // Only legacy streams can omit both fields. A missing output list or initial depth does not mean zero.
    if ('generations' in event || 'preservedDepth' in event || 'completedSteps' in event) {
      if (!textRows(generations, operations.length - prints.length)
          || typeof preservedDepth !== 'number' || !Number.isSafeInteger(preservedDepth)
          || preservedDepth < 0 || preservedDepth + goals.length > 256) return false
      rows.push(...generations)
    }
    return rows.join('\n').length <= 8192
  }
  const { depth, preview, expiresAt } = event
  return only('depth', 'preview', 'expiresAt') && typeof depth === 'number' && Number.isSafeInteger(depth)
    && depth > 0 && depth <= 64 && textRows(preview, 3) && preview.length === Math.min(depth, 3)
    && typeof expiresAt === 'number' && Number.isSafeInteger(expiresAt) && expiresAt > 0
}

// The host retrieves its sealed proposal by a single-use ID. Page content must never supply execution parameters.
export async function sendConfirmation(id: string, decision: boolean | 'automatic', signal?: AbortSignal): Promise<void> {
  const response = await fetch('/api/confirm', {
    method: 'POST',
    headers: clientHeaders(),
    redirect: 'error',
    body: JSON.stringify(decision === 'automatic' ? { id, approved: true, source: decision } : { id, approved: decision }),
    signal,
  }).catch(() => undefined)
  signal?.throwIfAborted()
  if (!response?.ok) throw Object.assign(new Error(), { code: 'invalidConfirmation' })
}

export interface ModelCapabilities {
  source: 'metadata' | 'probe' | 'unknown'
  reasoning?: boolean
  tools?: boolean
  vision?: boolean
  stream?: boolean
  version?: string
}

function validCapabilities(value: unknown): value is ModelCapabilities {
  if (!value || typeof value !== 'object') return false
  const caps = value as ModelCapabilities
  return (caps.source === 'metadata' || caps.source === 'probe' || caps.source === 'unknown')
    && (caps.version === undefined || typeof caps.version === 'string')
    && [caps.reasoning, caps.tools, caps.vision, caps.stream].every(v => v === undefined || typeof v === 'boolean')
}

export interface ModelCatalog {
  capabilities?: Record<string, ModelCapabilities>
  models: string[]
  unavailable?: { id: string; reason: 'unverified' | 'unsupported' }[]
}

function isModelCatalog(value: unknown): value is ModelCatalog {
  if (!value || typeof value !== 'object') return false
  const { models, unavailable, capabilities } = value as ModelCatalog
  return Array.isArray(models) && models.every(id => typeof id === 'string' && id.trim())
    && (capabilities === undefined || (!!capabilities && typeof capabilities === 'object'
      && !Array.isArray(capabilities) && Object.values(capabilities).every(validCapabilities)))
    && (unavailable === undefined || (Array.isArray(unavailable) && unavailable.every(item =>
      typeof item?.id === 'string' && item.id.trim() && (item.reason === 'unverified' || item.reason === 'unsupported'))))
}

type ModelRequest = InferenceOptions & {
  budget?: TaskBudget
  language: Language
  provider: ProviderName
  apiKey: string
  baseURL?: string
}

async function requestModels(path: '/api/models' | '/api/models/probe', params: ModelRequest, signal?: AbortSignal): Promise<unknown> {
  const resp = await fetch(path, {
    method: 'POST',
    headers: clientHeaders(),
    body: JSON.stringify(params),
    redirect: 'error',
    signal,
  }).catch(error => {
    if (signal?.aborted) throw error
    throw Object.assign(new Error(), { code: error?.name === 'TimeoutError' ? 'modelsTimeout' : 'modelsNetwork' })
  })
  const data = await resp.json().catch(() => undefined)
  if (!resp.ok) {
    throw Object.assign(new Error(data?.error || `HTTP ${resp.status}`), {
      code: data?.code,
      httpStatus: data?.status ?? (data?.code ? undefined : resp.status),
    })
  }
  return data
}

export async function probeModel(params: ModelRequest & { model: string; approved: true }, signal?: AbortSignal) {
  if (params.approved !== true || !params.model.trim()) throw Object.assign(new Error(), { code: 'modelUnverified' })
  // Use synthetic data only. A run payload can include user history or device information.
  const { provider, apiKey, baseURL, model, protocol, language, reasoningEffort, stream, vision, maxOutputTokens, budget } = params
  const request = { provider, apiKey, baseURL, model, protocol, language, reasoningEffort, stream, vision, maxOutputTokens, budget, approved: true }
  const data = await requestModels('/api/models/probe', request, signal)
  if (!data || typeof data !== 'object' || !('capabilities' in data) || !validCapabilities(data.capabilities))
    throw Object.assign(new Error(), { code: 'modelsInvalid' })
  return data.capabilities
}

// A valid empty list and an unreadable response require different guidance.
export async function fetchModels(params: ModelRequest, signal?: AbortSignal): Promise<ModelCatalog> {
  const data = await requestModels('/api/models', params, signal)
  if (!isModelCatalog(data)) throw Object.assign(new Error(), { code: 'modelsInvalid' })
  return data
}

type EventHandler = (event: StreamEvent) => void

export async function streamRun(
  payload: RunPayload,
  onEvent: EventHandler,
  signal?: AbortSignal,
  approval?: { mode: ApprovalMode; signal: AbortSignal },
): Promise<void> {
  const automatic = approval?.mode === 'automatic'
  const approvals = approval?.signal
  const resp = await fetch('/api/run', {
    method: 'POST',
    headers: clientHeaders(),
    body: JSON.stringify(payload),
    redirect: 'error',
    signal,
  })

  if (!resp.ok) {
    let code: string | undefined
    let message = `HTTP ${resp.status}`
    try {
      const data = (await resp.json()) as { error?: string; code?: string }
      code = data.code
      message = data.error || message
    }
    catch {
      // Retain the HTTP status text.
    }
    throw Object.assign(new Error(message), { code })
  }

  if (!resp.body) {
    throw Object.assign(new Error(), { code: 'noStream' })
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const confirmations = new Set<string>()
  let linked = false
  let finished = false

  while (true) {
    const { done, value } = await reader.read()
    if (done)
      break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const line = part.trim()
      if (!line.startsWith('data:'))
        continue
      const json = line.slice(5).trim()
      if (!json)
        continue
      let event: StreamEvent
      try { event = JSON.parse(json) as StreamEvent }
      catch { continue }
      if (!event || typeof event !== 'object') continue
      // Drafts and private reasoning never belong in the conversation or progress panel.
      if (finished || event.type === 'answer_delta' || event.type === 'reasoning_delta') continue
      if (event.type === 'progress' && (approvals?.aborted || typeof event.current !== 'string'
        || !Array.isArray(event.completed) || !event.completed.every(item => typeof item === 'string')
        || !Array.isArray(event.pending) || !event.pending.every(item => typeof item === 'string')
        || event.waiting !== undefined && typeof event.waiting !== 'string')) continue
      if (event.type === 'done' || event.type === 'error' || event.type === 'cancelled') finished = true
      if (event.type === 'run_started') {
        // IDs only locate native records. Ignore late duplicates and keep malformed records from blocking approval or execution.
        if (payload.debugLink !== true || linked || Object.keys(event).length !== 2
          || typeof event.runId !== 'string' || !uuid.test(event.runId)) continue
        linked = true
      }
      if (event.type === 'confirmation') {
        // Stop may still be in flight. Suppress new cards and replies while waiting for the host to report completed work.
        if (approvals?.aborted) continue
        try {
          if (!validConfirmation(event) || confirmations.has(event.id)) {
            throw Object.assign(new Error(), { code: 'invalidConfirmation' })
          }
          confirmations.add(event.id)
          // Only the host can describe the scope. High-impact actions always require the user.
          if (automatic && (event.kind === 'sequence' || (event.kind === 'task' && !event.highImpact))) {
            signal?.throwIfAborted()
            await sendConfirmation(event.id, 'automatic', approvals)
            continue
          }
        }
        catch (error) {
          if (approvals?.aborted) continue
          // Keys may already be in flight if the receipt is lost. End the turn without retrying or requesting manual approval again.
          await reader.cancel().catch(() => {})
          throw error
        }
      }
      onEvent(event)
    }
  }
  if (!finished) throw Object.assign(new Error(), { code: 'noStream' })
}
