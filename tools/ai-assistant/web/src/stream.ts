import type { Confirmation, HandoffAction, HandoffOffer, HandoffPayload, ProviderName, RunPayload, StreamEvent } from './types.js'
import type { Language } from './i18n.js'

export type ApprovalMode = 'manual' | 'automatic' | 'sandbox'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function handoffOffer(value: unknown): HandoffOffer | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return
  const { ticket, apply, document } = value as Record<string, unknown>
  if (typeof ticket !== 'string' || !uuid.test(ticket) || typeof apply !== 'boolean'
    || typeof document !== 'boolean' || !(apply || document)) return
  return { ticket, apply, document }
}

// A missing or older sidecar must leave the existing foreground choices usable.
export async function sandboxAvailable(): Promise<boolean> {
  try {
    const response = await fetch('/api/health', { cache: 'no-store', redirect: 'error' })
    if (!response.ok) return false
    const health = await response.json()
    return health?.ok === true && health.sandbox === true
  }
  catch {
    return false
  }
}

function textRows(value: unknown, limit: number): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every(row => typeof row === 'string' && row.trim())
}

// Accept only the two known host proposals. Never route an unknown, mixed or partial request to the legacy clear-stack control.
export function validConfirmation(value: unknown, handoff?: HandoffAction): value is Confirmation {
  if (!value || typeof value !== 'object') return false
  const event = value as Record<string, unknown>
  if (event.type !== 'confirmation' || typeof event.id !== 'string' || !event.id.trim()) return false
  // A handoff is a new foreground proposal. It cannot reuse a legacy approval or a supplemental step.
  if (handoff === 'document') return false
  if (handoff === 'apply') {
    if (event.kind !== 'sequence' || event.handoff !== true || !('generations' in event)
      || !('preservedDepth' in event) || 'completedSteps' in event) return false
  }
  else if ('handoff' in event) return false
  const only = (...fields: string[]) => Object.keys(event).every(k => k === 'type' || k === 'id' || fields.includes(k))
  if (event.kind === 'sequence') {
    const { intent, operations, goals, prints, generations, preservedDepth, completedSteps } = event
    // Include power-on explicitly in the same approval. It costs no step and older proposals omit the field.
    if (!only('kind', 'intent', 'wake', 'operations', 'goals', 'prints', 'generations', 'preservedDepth', 'completedSteps', 'handoff')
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
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(decision === 'automatic' ? { id, approved: true, source: decision } : { id, approved: decision }),
    signal,
  }).catch(() => undefined)
  signal?.throwIfAborted()
  if (!response?.ok) throw Object.assign(new Error(), { code: 'invalidConfirmation' })
}

export interface ModelCatalog {
  models: string[]
  unavailable?: { id: string; reason: 'unverified' | 'unsupported' }[]
}

function isModelCatalog(value: unknown): value is ModelCatalog {
  if (!value || typeof value !== 'object') return false
  const { models, unavailable } = value as ModelCatalog
  return Array.isArray(models) && models.every(id => typeof id === 'string' && id.trim())
    && (unavailable === undefined || (Array.isArray(unavailable) && unavailable.every(item =>
      typeof item?.id === 'string' && item.id.trim() && (item.reason === 'unverified' || item.reason === 'unsupported'))))
}

// A valid empty list and an unreadable response require different guidance.
export async function fetchModels(params: {
  language: Language
  provider: ProviderName
  apiKey: string
  baseURL?: string
}, signal?: AbortSignal): Promise<ModelCatalog> {
  const resp = await fetch('/api/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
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
  if (!isModelCatalog(data)) throw Object.assign(new Error(), { code: 'modelsInvalid' })
  return data
}

type EventHandler = (event: StreamEvent) => void

export function streamRun(
  payload: RunPayload,
  onEvent: EventHandler,
  signal?: AbortSignal,
  approval?: { mode: ApprovalMode; signal: AbortSignal },
): Promise<void> {
  // Capture the restriction before the first await. It never authorizes a device, copy or transfer.
  const sandboxOnly = approval?.mode === 'sandbox' || payload.sandboxOnly === true
  return streamEvents({ path: '/api/run', body: { ...payload, sandboxOnly: sandboxOnly || undefined },
    automatic: approval?.mode === 'automatic' }, onEvent, signal, approval?.signal)
}

export async function streamHandoff(
  { conversationId, ticket, action, language, debugLink }: HandoffPayload,
  onEvent: EventHandler,
  signal: AbortSignal,
  approvals: AbortSignal,
): Promise<void> {
  // Build a closed payload. Never forward the source request, provider credentials or chat history.
  if (typeof ticket !== 'string' || !uuid.test(ticket) || (action !== 'apply' && action !== 'document'))
    throw Object.assign(new Error(), { code: 'handoffExpired' })
  const body = { conversationId, ticket, action, language, ...(debugLink === true && { debugLink }) }
  try {
    await streamEvents({ path: '/api/handoff', body }, onEvent, signal, approvals)
  }
  catch (error) {
    // A print or native save may already have taken effect. Never retry or echo a rejected request body.
    if (signal.aborted) throw error
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    throw Object.assign(new Error(), { code: typeof code === 'string' ? code : 'handoffUnknown' })
  }
}

async function streamEvents(
  request: { path: '/api/run'; body: RunPayload; automatic: boolean } | { path: '/api/handoff'; body: HandoffPayload },
  onEvent: EventHandler, signal?: AbortSignal, approvals?: AbortSignal,
): Promise<void> {
  const handoff = request.path === '/api/handoff' ? request.body.action : undefined
  const resp = await fetch(request.path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request.body),
    ...(handoff && { redirect: 'error', credentials: 'omit' }),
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
    throw Object.assign(new Error(), { code: handoff ? 'handoffUnknown' : 'noStream' })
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
      // Only a terminal result may publish model text. A late event cannot replace
      // an answer, grant a handoff or trigger automatic approval on a closed turn.
      if (finished || event.type === 'answer_delta') continue
      if (handoff && event.type === 'error' && event.code === 'handoffExpired')
        event = { type: 'error', code: 'handoffExpired', message: '' }
      if (event.type === 'done' || event.type === 'error' || event.type === 'cancelled') finished = true
      if (event.type === 'run_started') {
        // IDs only locate native records. Ignore late duplicates and keep malformed records from blocking approval or execution.
        if (request.body.debugLink !== true || linked || Object.keys(event).length !== 2
          || typeof event.runId !== 'string' || !uuid.test(event.runId)) continue
        linked = true
      }
      if (event.type === 'confirmation') {
        // Stop may still be in flight. Suppress new cards and replies while waiting for the host to report completed work.
        if (approvals?.aborted) continue
        try {
          if (request.path === '/api/run' && request.body.sandboxOnly)
            throw Object.assign(new Error(), { code: 'sandboxBlocked' })
          if (!validConfirmation(event, handoff) || confirmations.has(event.id) || (handoff && confirmations.size)) {
            throw Object.assign(new Error(), { code: 'invalidConfirmation' })
          }
          confirmations.add(event.id)
          // Use the mode captured at send time. Validate each proposal and answer its ID once. The user must always approve a clear.
          if (request.path === '/api/run' && request.automatic && event.kind === 'sequence') {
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
  if (!finished) throw Object.assign(new Error(), { code: handoff ? 'handoffUnknown' : 'noStream' })
}
