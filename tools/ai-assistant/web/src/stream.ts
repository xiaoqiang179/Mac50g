import type { Confirmation, ProviderName, RunPayload, StreamEvent } from './types.js'
import type { Language } from './i18n.js'

export type ApprovalMode = 'manual' | 'automatic' | 'sandbox'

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
export function validConfirmation(value: unknown): value is Confirmation {
  if (!value || typeof value !== 'object') return false
  const event = value as Record<string, unknown>
  if (event.type !== 'confirmation' || typeof event.id !== 'string' || !event.id.trim()) return false
  const only = (...fields: string[]) => Object.keys(event).every(k => k === 'type' || k === 'id' || fields.includes(k))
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
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(decision === 'automatic' ? { id, approved: true, source: decision } : { id, approved: decision }),
    signal,
  }).catch(() => undefined)
  signal?.throwIfAborted()
  if (!response?.ok) throw Object.assign(new Error(), { code: 'invalidConfirmation' })
}

// Ask the backend for the model IDs available from this provider.
export async function fetchModels(params: {
  language: Language
  provider: ProviderName
  apiKey: string
  baseURL?: string
}): Promise<string[]> {
  const resp = await fetch('/api/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  })
  const data = (await resp.json().catch(() => ({}))) as { models?: string[]; error?: string; code?: string }
  if (!resp.ok) {
    throw Object.assign(new Error(data.error || `HTTP ${resp.status}`), { code: data.code })
  }
  return data.models ?? []
}

// Stream /api/run events to onEvent and throw on failure.
export async function streamRun(
  payload: RunPayload,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
  approval?: { mode: ApprovalMode; signal: AbortSignal },
): Promise<void> {
  // Capture the restriction before the first await. It never authorizes a device, copy or transfer.
  const sandboxOnly = approval?.mode === 'sandbox' || payload.sandboxOnly === true
  const resp = await fetch('/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, sandboxOnly: sandboxOnly || undefined }),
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
      if (event.type === 'run_started') {
        // IDs only locate native records. Ignore late duplicates and keep malformed records from blocking approval or execution.
        if (payload.debugLink !== true || linked || Object.keys(event).length !== 2 || typeof event.runId !== 'string'
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.runId)) continue
        linked = true
      }
      if (event.type === 'confirmation') {
        // Stop may still be in flight. Suppress new cards and replies while waiting for the host to report completed work.
        if (approval?.signal.aborted) continue
        try {
          if (sandboxOnly) throw Object.assign(new Error(), { code: 'sandboxBlocked' })
          if (!validConfirmation(event) || confirmations.has(event.id)) {
            throw Object.assign(new Error(), { code: 'invalidConfirmation' })
          }
          confirmations.add(event.id)
          // Use the mode captured at send time. Validate each proposal and answer its ID once. The user must always approve a clear.
          if (approval?.mode === 'automatic' && event.kind === 'sequence') {
            signal?.throwIfAborted()
            await sendConfirmation(event.id, 'automatic', approval.signal)
            continue
          }
        }
        catch (error) {
          if (approval?.signal.aborted) continue
          // Keys may already be in flight if the receipt is lost. End the turn without retrying or requesting manual approval again.
          await reader.cancel().catch(() => {})
          throw error
        }
      }
      onEvent(event)
    }
  }
}
