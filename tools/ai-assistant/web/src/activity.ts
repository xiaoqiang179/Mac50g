import type { ActivityEntry, ChatMessage, Evidence, HistorySelection, RunPayload, SandboxEvidence, StreamEvent } from './types.js'
import { buildToolRecord, isManualTool, isSandboxTool, sequenceStatus, validReadback } from './tool-summary.js'

// Merge only consecutive reasoning deltas. A tool call or a new model turn closes the current entry.
export function finishActivity(entries: ActivityEntry[]): void {
  const last = entries.at(-1)
  if (last?.type === 'reasoning') last.streaming = false
}

export function finishRun(entries: ActivityEntry[]): void {
  finishActivity(entries)
  // Status changes close reasoning only. Wait for the end of the SSE stream before flagging missing tool results.
  for (const entry of entries) {
    if (entry.type !== 'tool' || entry.tool.status !== 'running') continue
    if (entry.tool.name === 'execute_sequence' || isSandboxTool(entry.tool.name)) entry.tool.status = 'unknown'
    if (entry.tool.name === 'read_calculator' || entry.tool.name === 'read_recap' ||
      entry.tool.name === 'read_history' || isManualTool(entry.tool.name)) entry.tool.status = 'error'
  }
}

export function evidenceLabel(evidence: Evidence) {
  // Only the device result can supply an execution check mark.
  switch (evidence.status) {
    case 'answered': return 'answerOnly'
    case 'awaiting_confirmation': return 'awaitingConfirmation'
    case 'rejected': return 'taskRejected'
    case 'partial': return 'partial'
    case 'unknown': return 'sequenceUnknown'
    case 'pending': return 'waitingForDevice'
    case 'failed': return 'executionFailed'
    case 'insufficient': return 'insufficientEvidence'
    case 'mismatch': return 'mismatch'
    case 'readback': return 'unchecked'
  }
  if (evidence.mismatch) return 'mismatch'
  if (evidence.verified) return 'verified'
  return evidence.readBack ? 'unchecked' : 'unavailable'
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function sandboxEvidence(source: SandboxEvidence): SandboxEvidence | undefined {
  if (!source || !Number.isSafeInteger(source.attempt) || source.attempt < 0) return
  const { attempt, receipt, display, image, printer } = source
  const evidence: SandboxEvidence = { attempt }
  if (typeof receipt === 'string') evidence.receipt = receipt
  if (typeof display?.kind === 'string' && typeof display.text === 'string')
    evidence.display = { kind: display.kind, text: display.text }
  if (isCount(source.restores)) evidence.restores = source.restores
  if (isCount(source.restarts)) evidence.restarts = source.restarts
  if (isCount(source.newPrinterBytes)) evidence.newPrinterBytes = source.newPrinterBytes
  // Keep LCD measurements distinct from RPN objects. Only show the program recorded at EVAL.
  if (receipt && display?.kind === 'algebraic' && typeof source.algebraicValue === 'string')
    evidence.algebraicValue = source.algebraicValue
  if (receipt && isCount(source.evaluation?.depth)) {
    const { depth, body } = source.evaluation
    evidence.evaluation = { depth, ...(typeof body === 'string' && { body }) }
  }
  // Only inline PNG frames belong here. Never fetch a URL or copy arbitrary attachment metadata from the stream.
  if (image?.type === 'image' && image.mediaType === 'image/png' && typeof image.data === 'string'
    && /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(image.data))
    evidence.image = { type: 'image', mediaType: 'image/png', data: image.data }
  if (typeof printer?.text === 'string' && Number.isSafeInteger(printer.bytes)
    && (printer.bytes > 0 || (printer.bytes === 0 && !printer.text)))
    evidence.printer = { text: printer.text, bytes: printer.bytes }
  return evidence
}

export function projectEvidence(result: Evidence): Evidence {
  const { status, displayText, stack, verified, readBack, mismatch, completion, checks } = result
  const device: Evidence = { status, displayText, stack, verified, readBack, mismatch }
  if (result.sandbox !== undefined) {
    const sandbox = sandboxEvidence(result.sandbox)
    if (!sandbox) return { status: 'insufficient', verified: false }
    device.sandbox = sandbox
  }
  if (isCount(result.prints)) device.prints = result.prints
  // New replies cannot attach a legacy model verdict or grant authority through prose.
  if (typeof result.answerDelivered === 'boolean') return { ...device, answerDelivered: result.answerDelivered }
  // Older streams may include itemized assessments.
  if (completion !== 'complete' && completion !== 'partial' && completion !== 'uncertain') return device
  const projected: Evidence = { ...device, completion }
  if (Array.isArray(checks)) {
    projected.checks = checks.flatMap(row => {
      if (!row || typeof row.requirement !== 'string' || typeof row.finding !== 'string'
        || !['met', 'missing', 'uncertain'].includes(row.status) || !Array.isArray(row.evidence)
        || !row.evidence.every(ref => typeof ref === 'string')) return []
      const { requirement, status, evidence, finding } = row
      return [{ requirement, status, evidence, finding }]
    })
  }
  return projected
}

export function completeMessage(message: ChatMessage, result: Extract<StreamEvent, { type: 'done' }>['result']): void {
  finishActivity(message.activity)
  if (!message.text && result.answer)
    applyActivityEvent(message.activity, { type: 'answer_delta', text: result.answer })
  message.text = message.text || result.answer

  // Clarifications and recaps have no device checks. Keep the question for the next turn without fabricating a failed readback.
  const { status, displayText, stack, verified, readBack, mismatch } = result
  if (!result.sandbox && !status && !verified && !mismatch && !readBack && displayText === undefined && !stack && !result.keys.length) {
    if (message.localOnly || result.toolCallCount === 0) return
    // resolve_turn counts as a call and manual searches are counted separately. Inspect the cards to detect a recap-only turn.
    const calls = message.activity.flatMap(e => e.type === 'tool' && !isManualTool(e.tool.name) ? [e.tool] : [])
    if (calls.length === 1 && calls[0].name === 'read_recap' && calls[0].status === 'done') return
  }
  message.evidence = projectEvidence(result)
}

export function applyActivityEvent(entries: ActivityEntry[], event: StreamEvent): void {
  if (event.type === 'reasoning_delta') {
    if (!event.text) return
    const last = entries.at(-1)
    if (last?.type === 'reasoning' && last.streaming) {
      last.text += event.text
    }
    else {
      entries.push({ id: `reasoning-${entries.length}`, type: 'reasoning', text: event.text, streaming: true })
    }
  }
  else if (event.type === 'answer_delta') {
    if (!event.text) return
    finishActivity(entries)
    const last = entries.at(-1)
    if (last?.type === 'answer') last.text += event.text
    else entries.push({ id: `answer-${entries.length}`, type: 'answer', text: event.text })
  }
  else if (event.type === 'tool_start') {
    finishActivity(entries)
    entries.push({ id: `tool-${entries.length}`, type: 'tool', tool: buildToolRecord(event.id, event.name, 'running') })
  }
  else if (event.type === 'tool_result') {
    // Providers may reuse call IDs in later turns. Never overwrite a completed result with the same ID.
    const entry = entries.find(e => e.type === 'tool' && e.tool.id === event.id
      && e.tool.name === event.name && e.tool.status === 'running')
    if (entry?.type !== 'tool') return
    if (isSandboxTool(event.name) || event.name === 'search_manual') {
      // The final evidence owns the LCD and tape. Progress cards never retain raw programs, frames or errors.
      entry.tool = buildToolRecord(event.id, event.name, event.error ? 'error' : 'done', event.result)
      return
    }
    if (event.name === 'read_recap') {
      // The answer owns the recap. The card records availability only, excluding private state, credentials and raw errors.
      const r = event.result
      if (!event.error && r && typeof r === 'object' && 'available' in r && typeof r.available === 'boolean') {
        entry.tool.result = { available: r.available }
        entry.tool.status = 'done'
      }
      else entry.tool.status = 'error'
      return
    }
    if (event.name === 'execute_sequence') {
      entry.tool.status = sequenceStatus(event.result, event.error)
      entry.tool.errorText = event.errorText
    }
    else if (event.name === 'read_calculator' && !validReadback(event.result)) entry.tool.status = 'error'
    else entry.tool.status = event.error ? 'error' : 'done'
    entry.tool.error = event.error
    entry.tool.result = event.result
  }
}

function historyStatus(message: ChatMessage): HistorySelection['status'] {
  if (message.error) return 'error'
  if (message.stopped) return 'stopped'
  return message.text.trim() ? 'kept' : 'empty'
}

// Carry only completed replies into the next turn. The server handles protocol replay of reasoning and signatures within a tool loop.
export function modelHistory(messages: ChatMessage[]): RunPayload['history'] {
  return messages.filter(m => !m.localOnly && historyStatus(m) === 'kept').map(message => ({
    role: message.role,
    content: message.text.trim(),
  }))
}

export function requestHistory(messages: ChatMessage[], debugLink: boolean):
  Pick<RunPayload, 'history' | 'debugLink' | 'historySelection'> {
  // A local delivery and its reply never become model instructions or diagnostic history entries.
  messages = messages.filter(message => !message.localOnly)
  const history = modelHistory(messages)
  if (!debugLink) return { history }

  // Report positions, lengths and exclusion reasons for the last 64 entries. Omit excluded text, reasoning and tool data.
  const start = Math.max(0, messages.length - 64)
  const historySelection = messages.slice(start).map((message, offset) => ({
    index: start + offset, role: message.role, status: historyStatus(message), chars: message.text.length,
  }))
  return { history, debugLink, historySelection }
}
