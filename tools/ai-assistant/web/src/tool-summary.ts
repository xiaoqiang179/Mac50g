import { hasTranslation, language, t, type TextKey } from './i18n.js'
import type { ToolCallRecord, ToolStatus } from './types.js'

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export function toolTitle(name: string): string {
  const key = `tool.${name}`
  return hasTranslation(key) ? t(key) : name
}

const toolLabels = {
  running: 'running', done: 'done', error: 'failed', executed: 'executed',
  readback: 'foregroundRead', waiting: 'waitingInput', notSent: 'notSent', unfinished: 'unfinished', returned: 'returnPending',
  interrupted: 'interrupted', partial: 'partial', unknown: 'unknown', rejected: 'sequenceDeclined',
} satisfies Record<ToolStatus, TextKey>

export function toolStatusLabel(status: ToolStatus): string {
  return t(toolLabels[status])
}

const sandboxTools = new Set(['start_sandbox', 'read_sandbox', 'sandbox_keys', 'sandbox_program',
  'sandbox_checkpoint', 'read_history', 'finish_sandbox', 'return_to_foreground'])

export function isSandboxTool(name: string): boolean {
  return sandboxTools.has(name)
}

export function isManualTool(name: string): boolean {
  return name === 'search_manual' || name === 'search_hp50g_manual'
}

function historyPage(result: unknown) {
  const { from, count, total } = asRecord(result)
  if (typeof from !== 'number' || !Number.isSafeInteger(from) || from < 1 || from > 64 ||
    typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > 6 ||
    typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || total > 64 ||
    (count && from + count - 1 > total)) return
  return { from, count, total }
}

function sandboxProgress(result: unknown, error: boolean) {
  const { role, status, attempt, confirmed, outcome, display, references } = asRecord(result)
  if (role !== 'sandbox' || typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 0)
    return { status: error ? 'error' as const : 'unknown' as const }
  let state: ToolStatus = 'unknown'
  if (error || status === 'error' || status === 'romError') state = 'error'
  else if (status === 'prompt') state = 'waiting'
  else if (status === 'screenChanged' || status === 'timedOut' || status === 'stopped') state = 'interrupted'
  else if (status === 'ok' || status === 'verified') state = 'done'
  else if (status === 'interrupted' || status === 'rejected' || status === 'partial') state = status
  // Retain only the public, confirmed portion of each call. A chord stays distinct from sequential taps.
  const keys = Array.isArray(confirmed) && confirmed.every(chord => Array.isArray(chord)
    && chord.length > 0 && chord.length <= 3 && chord.every(key => typeof key === 'string' && /^[A-Za-z0-9]+$/.test(key)))
    ? confirmed.map(chord => chord.join(' + ')).join(' · ') : undefined
  const kind = asRecord(display).kind
  const screen = typeof kind === 'string' ? `sandboxScreen.${kind}` : ''
  const action = typeof outcome === 'string' ? `sandboxOutcome.${outcome}` : ''
  const pages = manualPages(references)
  return { status: state, attempt, keys, pages,
    screen: hasTranslation(screen) ? screen : undefined, action: hasTranslation(action) ? action : undefined }
}

function sandboxDetail(progress: ReturnType<typeof sandboxProgress>): string {
  if (progress.attempt === undefined) return ''
  const lines = [t('sandboxOnlyObservation'), t('sandboxAttempt', progress.attempt)]
  if (progress.action) lines.push(t(progress.action))
  if (progress.keys) lines.push(t('sandboxKeys', progress.keys))
  if (progress.screen) lines.push(t('display', t(progress.screen)))
  return [...lines, ...progress.pages.map(pageLabel)].join('\n')
}

// Show verifiable public fields only. Array positions do not establish stack levels and missing soft keys are not empty slots.
function stackLevels(stack: unknown) {
  const { levels, depth } = asRecord(stack)
  if (!Array.isArray(levels) || levels.length !== depth || !levels.every((row, index) => {
    const { level, type, value } = asRecord(row)
    return level === index + 1 && typeof type === 'string'
      && (type === 'unknown' ? value === null : typeof value === 'string' && value.length > 0)
  })) return
  return levels
}

function validDisplay(display: unknown): display is { text: string; softkeys: string[] } {
  const { text, softkeys } = asRecord(display)
  return typeof text === 'string' && Array.isArray(softkeys) && softkeys.length === 6
    && softkeys.every(key => typeof key === 'string')
}

function displayLines(display: unknown): string[] {
  if (!validDisplay(display)) return [t('displayUnavailable')]
  const { text, softkeys } = display
  // These are protocol markers only in the six menu slots. Keep the LCD body verbatim.
  const labels = softkeys.map((key, i) => {
    const label = key === '[未识别]' ? t('unknownSoftkey') : key === '[空]' || !key ? '—' : key
    return 'F' + (i + 1) + ' · ' + label
  })
  return [t('display', text), labels.join('  ')]
}

function unconfirmedDisplay(raw: Record<string, unknown>) {
  return raw.kind === 'unknown' || (raw.kind === undefined && asRecord(raw.deviceStack).visibility === 'unconfirmed')
}

// RAM sampled behind a dialog can hold temporary operands. Never present
// provisional values as an empty or verified user stack.
function visibleStack(raw: Record<string, unknown>) {
  if (!unconfirmedDisplay(raw) && raw.main !== false && !raw.deviceStack) return raw.stack
}

export function validReadback(result: unknown): boolean {
  const raw = asRecord(result)
  const { stack, display, shutdown } = raw
  // Power-off is an explicit state. Missing screen and stack data cannot establish an empty stack.
  if (shutdown === true) return stack === null && display === null
  return !!stackLevels(visibleStack(raw)) && validDisplay(display)
}

// A broken stream or missing result can lack an error. Progress alone proves neither completion nor task verification.
export function sequenceStatus(result: unknown, error?: string): ToolStatus {
  const { status, executed, total, steps, stack, display, printer, error: issue } = asRecord(result)
  if (status === 'rejected') {
    const { wake } = asRecord(issue)
    return wake === 'unknown' ? 'unknown' : wake === 'sent' ? 'interrupted' : 'rejected'
  }
  if (status === 'interrupted') return typeof executed === 'number' && executed > 0 ? 'partial' : 'interrupted'
  if (error || issue || status !== 'completed' || typeof total !== 'number' || total < 1 || executed !== total
    || !Array.isArray(steps) || steps.length !== total || !validDisplay(display)) return 'unknown'
  const { available, bytes, text } = asRecord(printer)
  if (available !== true || typeof bytes !== 'number' || !Number.isSafeInteger(bytes)
    || bytes < 0 || typeof text !== 'string' || (bytes === 0 && text)) return 'unknown'
  const final = stackLevels(stack)
  if (!final) return 'unknown'
  for (const [index, step] of steps.entries()) {
    const levels = stackLevels(step?.stack)
    if (!levels || step.step !== index + 1) return 'unknown'
    if (index === total - 1 && (levels.length !== final.length ||
      levels.some((row, i) => row.type !== final[i].type || row.value !== final[i].value))) return 'unknown'
  }
  return 'executed'
}

function stackLines(value: unknown): string[] {
  const levels = stackLevels(value)
  if (!levels) return [t('stackUnavailable')]
  if (!levels.length) return [t('emptyStack')]
  return levels.map((raw, i) => {
    const { value } = asRecord(raw)
    return `  ${i + 1} · ${typeof value === 'string' ? value : t('unknownObject')}`
  })
}

function stepLabel(value: unknown): string {
  const { push, cmd, keys } = asRecord(value)
  if (typeof push === 'string') return t('push', push)
  if (typeof cmd === 'string') return cmd
  return Array.isArray(keys) && keys.every(key => typeof key === 'string') ? keys.join(' ') : '—'
}

function sequenceDetail(result: Record<string, unknown>, error?: string, errorText?: ToolCallRecord['errorText']): string {
  const status = sequenceStatus(result, error)
  const lines = [status === 'executed' ? t('checkingGoal') : status === 'unknown' ? t('sequenceUnknown') : toolStatusLabel(status)]
  if (Number.isSafeInteger(result.executed) && Number.isSafeInteger(result.total)) {
    lines.push(t('sequenceProgress', result.executed, result.total))
  }
  if (result.error) {
    const { message, inputSent, step, wake } = asRecord(result.error)
    const sent = t(inputSent === false ? 'notSent' : inputSent === true ? 'sent' : 'sentUnknown')
    if (wake === 'sent' || wake === 'unknown') lines.push('ON · ' + t(wake === 'sent' ? 'sent' : 'sentUnknown'))
    if (Number.isSafeInteger(step)) lines.push(`${t('sequenceIssue', step)} · ${sent}`)
    else if (!wake) lines.push(sent)
    // Language changes redraw only the explanation, never the captured result or the send state.
    const detail = errorText?.[language.value]
    if (typeof detail === 'string' && detail.trim()) lines.push(detail)
    else if (typeof message === 'string') lines.push(message)
  }
  // Expand only attempted operations with their own snapshots. Exclude unexecuted steps and stale frames after failure.
  if (Array.isArray(result.steps)) {
    for (const raw of result.steps) {
      const { step, op, stack } = asRecord(raw)
      if (Number.isSafeInteger(step)) lines.push('', t('sequenceStep', step, stepLabel(op)), ...stackLines(stack))
    }
    if (!result.steps.length && result.stack) lines.push('', ...stackLines(result.stack))
  }
  if (result.display) lines.push('', ...displayLines(result.display))
  const paper = asRecord(result.printer)
  if (paper.available === false) lines.push('', t('printerUnavailable'))
  if (paper.available === true && Number.isSafeInteger(paper.bytes)) {
    lines.push('', t('paperDelta', paper.bytes))
    if (typeof paper.text === 'string' && paper.text) lines.push(paper.text)
  }
  return lines.join('\n')
}

function handbookTitle(result: Record<string, unknown>): string {
  return t(result.mode === 'vector' ? 'handbookVector' : result.mode === 'text' ? 'handbookText'
    : result.mode === 'reference' ? 'handbookReference' : 'handbookNone')
}

function manualPages(blocks: unknown) {
  if (!Array.isArray(blocks)) return []
  return blocks.flatMap(block => {
    // Keep file paths, image hashes, passage text and unrecognized error details off the card.
    const { id, startPage, endPage } = asRecord(block)
    if (typeof id !== 'string' || !/^[A-Z]\d{3,6}$/.test(id)
      || !Number.isSafeInteger(startPage) || !Number.isSafeInteger(endPage)) return []
    return [{ id, startPage, endPage }]
  })
}

function pageLabel({ id, startPage, endPage }: ReturnType<typeof manualPages>[number]): string {
  const pages = startPage === endPage ? t('page', startPage) : t('handbookPages', startPage, endPage)
  return `${id} · ${pages}`
}

function handbookDetail(result: Record<string, unknown>): string {
  // The budget can drop hits and some images may be missing. List only included excerpts and unique available images.
  const blocks = Array.isArray(result.blocks) ? result.blocks : []
  const figures = Array.isArray(result.figures) ? result.figures.map(asRecord) : []
  const lines = [t('handbookCounts', blocks.length, figures.filter(f => !f.issue).length), ...manualPages(blocks).map(pageLabel)]
  for (const issue of new Set(Array.isArray(result.issues) ? result.issues : [])) {
    if (typeof issue !== 'string') continue
    const key = `handbook.${issue}`
    if (issue === 'vector_unavailable' && result.mode === 'text') lines.push(t('handbookFallback'))
    else if (hasTranslation(key)) lines.push(t(key))
  }
  return lines.join('\n')
}

export function toolDetail(name: string, result: unknown, error?: string, errorText?: ToolCallRecord['errorText']): string {
  const r = asRecord(result)
  switch (name) {
    case 'execute_sequence':
      return sequenceDetail(r, error, errorText)
    case 'read_calculator':
      if (r.shutdown === true && validReadback(r)) return t('readPoweredOff')
      if (unconfirmedDisplay(r)) return [t('screenUnconfirmed'), '', ...displayLines(r.display)].join('\n')
      return [...stackLines(visibleStack(r)), '', ...displayLines(r.display)].join('\n')
    case 'read_recap':
      if (error || typeof r.available !== 'boolean') return t('recapFailed')
      return t(r.available ? 'recapFound' : 'recapEmpty')
    case 'search_manual':
      return r.format === 'original-v1' ? handbookDetail(r) : ''
    case 'search_hp50g_manual': {
      if (r.format === 'original-v1') return handbookDetail(r)
      const passages = Array.isArray(r['results']) ? r['results'].map(asRecord) : []
      return passages.map((passage) => {
        const page = typeof passage['page'] === 'number' ? t('page', passage['page']) : ''
        const printed = passage['printed_page'] ? t('printedPage', passage['printed_page']) : ''
        const line = passage['start_line'] ? t('line', passage['start_line']) : ''
        return `${passage['source']} ${[page + printed, line].filter(Boolean).join(' ')}\n${passage['text']}`
      }).join('\n\n') || t('noPassages')
    }
    default:
      // Expose only agreed public fields. Raw results from unknown tools may include device data.
      return ''
  }
}

// Copy only current, public display and stack fields. Keyboard maps, model-provided arguments,
// intermediate programs and private diagnostics do not belong to the operation card.
function foregroundCard(id: string, name: string, raw: Record<string, unknown>, failed: boolean): ToolCallRecord {
  const foreground = raw.role === 'foreground'
  const display = foreground && validDisplay(raw.display)
    ? { text: raw.display.text, softkeys: [...raw.display.softkeys] } : undefined
  const unconfirmed = foreground && unconfirmedDisplay(raw)
  const levels = foreground && stackLevels(visibleStack(raw))
  const stack = levels ? { depth: levels.length, levels: levels.map(({ level, type, value }) => ({ level, type, value })) } : undefined
  const receipts = Array.isArray(raw.receipts) && raw.receipts.every((row, i) => {
    const receipt = asRecord(row)
    return receipt.role === 'foreground' && receipt.step === i + 1 && validDisplay(receipt.display)
  }) ? raw.receipts.length : undefined
  const remaining = typeof raw.remaining === 'number' && Number.isSafeInteger(raw.remaining) && raw.remaining >= 0
    ? raw.remaining : undefined
  const issue = !!raw.error || failed
  const step = typeof raw.step === 'number' && Number.isSafeInteger(raw.step) && raw.step > 0 ? raw.step : undefined
  const shutdown = foreground && raw.shutdown === true
  const paper = asRecord(raw.paper)
  const addedBytes = foreground && paper.available === true && typeof paper.bytes === 'number'
    && Number.isSafeInteger(paper.bytes) && paper.bytes > 0 ? paper.bytes : undefined
  const wake = name === 'operate_calculator' && raw.wake !== undefined
  const awakened = wake && raw.wake === 'confirmed' && foreground && !issue && !shutdown &&
    raw.inputSent === true && raw.taskInputSent === false && !!remaining && raw.receipts === undefined
  const reread = raw.foregroundReadRequired === true || raw.changed === true
  let state: ToolStatus = 'unknown'
  if (name === 'read_calculator') {
    if (issue) state = 'error'
    else if (shutdown) state = 'done'
    else if (!unconfirmed) state = display ? 'readback' : 'error'
  }
  else if (wake) {
    // A confirmed power transition accounts for ON only. No batch receipt
    // or authorized suffix can be inferred from the wake observation.
    if (awakened) state = 'unfinished'
    else if (raw.wake === 'not_sent' && raw.inputSent === false && raw.receipts === undefined) state = 'notSent'
  }
  else if (raw.inputSent === false && !receipts) state = 'notSent'
  else if (foreground && raw.inputSent === true && receipts) {
    if (unconfirmed || issue || (remaining !== undefined && remaining > 0)) state = 'unfinished'
    else if (remaining === 0 && display) state = 'readback'
  }
  // Previous versions could return a reading without a separate power receipt.
  else if (display && !unconfirmed && !issue && raw.inputSent === undefined && raw.receipts === undefined) state = 'readback'
  return {
    id, name, status: state,
    get title() {
      if (wake) return t(awakened ? 'wakeConfirmed' : 'wakeCalculator')
      if (unconfirmed) return t('screenUnconfirmed')
      return toolTitle(name)
    },
    get detail() {
      if (shutdown && name === 'read_calculator') return t('readPoweredOff')
      const lines: string[] = []
      if (wake) {
        lines.push(t(awakened ? 'wakePending' : state === 'notSent' ? 'wakeNotSent' : 'wakeUnknown'))
        if (state === 'notSent' || (awakened && reread)) lines.push(t('wakeReadRequired'))
      }
      else if (name !== 'read_calculator' || !unconfirmed) {
        lines.push(state === 'unknown' ? t('sequenceUnknown') : toolStatusLabel(state))
      }
      if (unconfirmed) lines.push(t('screenUnconfirmed'))
      if (receipts && !wake) lines.push(t('batchReadback', receipts))
      if (remaining) lines.push(t('batchRemaining', remaining))
      if (step) lines.push(t('sequenceIssue', step))
      if (stack) lines.push('', ...stackLines(stack))
      if (display) lines.push('', ...displayLines(display))
      if (addedBytes) lines.push('', t('paperDelta', addedBytes))
      return lines.join('\n')
    },
  }
}

function activityCard(id: string, name: string, raw: Record<string, unknown>, failed: boolean): ToolCallRecord {
  const count = Array.isArray(raw.entries) ? raw.entries.length : undefined
  const total = typeof raw.total === 'number' && Number.isSafeInteger(raw.total) && raw.total >= 0 ? raw.total : undefined
  let state: ToolStatus = 'error'
  let label: TextKey | undefined
  if (!failed && !raw.error) {
    if (name === 'ask_user' && raw.status === 'waiting') {
      state = 'waiting'
      label = 'awaitingUser'
    }
    if (name === 'update_progress' && raw.status === 'shown') {
      state = 'done'
      label = 'planShown'
    }
    if (name === 'return_to_foreground' && raw.role === 'sandbox' && raw.status === 'returned'
      && raw.foregroundReadRequired === true) {
      state = 'returned'
      label = 'returnedFromSandbox'
    }
    if (count !== undefined && total !== undefined && count <= total) {
      if (name === 'read_task_history' && raw.historical === true ||
          name === 'read_history' && raw.role === 'sandbox' && raw.status === 'ok') {
        state = 'done'
        label = 'historyResults'
      }
    }
  }
  return {
    id, name, status: state,
    get title() { return toolTitle(name) },
    get detail() { return label ? t(label, count, total) : t('failed') },
  }
}

export function buildToolRecord(
  id: string,
  name: string,
  status: ToolCallRecord['status'],
  result?: unknown,
): ToolCallRecord {
  if (status !== 'running') {
    const raw = asRecord(result)
    if (name === 'operate_calculator' || (name === 'read_calculator' && raw.role === 'foreground'))
      return foregroundCard(id, name, raw, status === 'error')
    if (['ask_user', 'update_progress', 'read_task_history', 'return_to_foreground'].includes(name)
      || (name === 'read_history' && !('count' in raw) && !('from' in raw) && Array.isArray(raw.entries))) return activityCard(id, name, raw, status === 'error')
  }
  // Earlier private lookups emitted sandbox progress. Current searches use
  // the same original-source summary before and after device selection.
  if (name === 'search_manual' && asRecord(result).role !== 'sandbox') {
    const raw = asRecord(result)
    const original = raw.format === 'original-v1'
    const summary = original ? {
      mode: raw.mode, blocks: manualPages(raw.blocks), issues: raw.issues,
      figures: Array.isArray(raw.figures) ? raw.figures.map(f => ({ issue: !!asRecord(f).issue })) : [],
    } : undefined
    const rejected = raw.status === 'rejected'
    return {
      id, name, status: status === 'running' ? status : rejected ? 'rejected' : !original ? 'error' : status,
      get title() { return summary ? handbookTitle(summary) : toolTitle(name) },
      get detail() { return summary ? handbookDetail(summary) : '' },
    }
  }
  if (isSandboxTool(name) || name === 'search_manual') {
    const progress = status === 'running' ? undefined : sandboxProgress(result, status === 'error')
    if (name === 'read_history') {
      const page = historyPage(result)
      return {
        id, name, status: progress?.status === 'done' && !page ? 'error' : progress?.status ?? status,
        get title() { return toolTitle(name) },
        get detail() { return progress?.status === 'done' && page ? t('historyPage', page.from, page.count, page.total) : '' },
      }
    }
    return {
      id, name, status: progress?.status ?? status,
      get title() { return toolTitle(name) },
      get detail() { return progress ? sandboxDetail(progress) : '' },
    }
  }
  return {
    id,
    name,
    status,
    result,
    get title() {
      const summary = asRecord(this.result)
      return name === 'search_hp50g_manual' && summary.format === 'original-v1' ? handbookTitle(summary) : toolTitle(name)
    },
    get detail() {
      if (name === 'execute_sequence' || name === 'read_recap') {
        return this.status === 'running' ? '' : toolDetail(name, this.result, this.error, this.errorText)
      }
      const original = name === 'search_hp50g_manual' && asRecord(this.result).format === 'original-v1'
      if (this.error && !original) return this.error
      return this.result === undefined ? '' : toolDetail(name, this.result)
    },
  }
}
