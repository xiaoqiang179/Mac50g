import { t, translations, type TextKey } from './i18n.js'
import type { ToolCallRecord, ToolStatus } from './types.js'

// 把 MCP 工具调用映射为界面可读的标题与详情。按键与读回是 POC 的核心证据，
// 直接展示真实键名、屏幕文字与栈层解码结果。

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export function toolTitle(name: string): string {
  const key = `tool.${name}`
  return Object.hasOwn(translations, key) ? t(key as TextKey) : name
}

const toolLabels = {
  running: 'running', done: 'done', error: 'failed', executed: 'executed',
  interrupted: 'interrupted', partial: 'partial', unknown: 'unknown', rejected: 'sequenceDeclined',
} satisfies Record<ToolStatus, TextKey>

export function toolStatusLabel(status: ToolStatus): string {
  return t(toolLabels[status])
}

// 不能用数组下标补造栈层，也不能把缺失的软键当作空槽。只显示可核对的公开字段。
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
  return [t('display', text), softkeys.map((key, i) => `F${i + 1} · ${key || '—'}`).join('  ')]
}

export function validReadback(result: unknown): boolean {
  const { stack, display, shutdown } = asRecord(result)
  // 关机是一项明确的状态回执。没有栈和屏幕时，不能标成读取了空栈。
  return shutdown === true ? stack === null && display === null : !!stackLevels(stack) && validDisplay(display)
}

// SSE 中断或丢失返回值时，不能仅凭没有 error 就标成完成。执行进度也不代表任务核验结论。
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

function sequenceDetail(result: Record<string, unknown>, error?: string): string {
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
    if (typeof message === 'string') lines.push(message)
  }
  // 只展开实际尝试的操作和对应现场。失败时不把提案中的后缀或上一帧补成执行证据。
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
  return t(result.mode === 'vector' ? 'handbookVector' : result.mode === 'text' ? 'handbookText' : 'handbookNone')
}

function handbookDetail(result: Record<string, unknown>): string {
  // 命中项可能因预算被剔除，图片也可能缺失。只列实际纳入的原文和去重后可用的图片。
  const blocks = Array.isArray(result.blocks) ? result.blocks.map(asRecord) : []
  const figures = Array.isArray(result.figures) ? result.figures.map(asRecord) : []
  const lines = [t('handbookCounts', blocks.length, figures.filter(f => !f.issue).length)]
  for (const { id, startPage, endPage } of blocks) {
    // 卡片不回显文件路径、图片散列、检索正文或未经识别的错误详情。
    if (typeof id !== 'string' || !/^[A-Z]\d{3,6}$/.test(id)
        || !Number.isSafeInteger(startPage) || !Number.isSafeInteger(endPage)) continue
    const pages = startPage === endPage ? t('page', startPage) : t('handbookPages', startPage, endPage)
    lines.push(`${id} · ${pages}`)
  }
  for (const issue of new Set(Array.isArray(result.issues) ? result.issues : [])) {
    if (typeof issue !== 'string') continue
    const key = `handbook.${issue}`
    if (issue === 'vector_unavailable' && result.mode === 'text') lines.push(t('handbookFallback'))
    else if (Object.hasOwn(translations, key)) lines.push(t(key as TextKey))
  }
  return lines.join('\n')
}

function readbackLines(result: Record<string, unknown>): string[] {
  if (result.cancelled === true) return [t('keysCancelled')]

  const lines: string[] = []
  if (typeof result.readbackError === 'string') lines.push(t('readFailed', result.readbackError))
  if (result.pending === true) return [...lines, t('pending')]
  if (result.matched === false) {
    lines.push(typeof result.observed === 'string' ? t('observed', result.observed) : t('valueMismatch'))
  }
  else if (result.matched === null) lines.push(t('unknownValue'))
  else if (result.matched === true) lines.push(t('valueVerified'))

  const stack = asRecord(result.stack)
  const value = stack.formula ?? stack.text
  if (typeof value === 'string' && value) lines.push(t('top', value))
  const display = asRecord(result.display)
  if (display.available === false) {
    if (!result.readbackError) lines.push(t('displayUnavailable'))
  }
  else if (typeof display.text === 'string') {
    const elements = Array.isArray(display.elements) ? display.elements.map(asRecord) : []
    for (const item of elements) {
      if (item.selected === true && typeof item.text === 'string') {
        const position = typeof item.x === 'number' && typeof item.y === 'number' ? ` (${item.x}, ${item.y})` : ''
        lines.push(t('selected', item.text + position))
      }
    }
    lines.push(display.text || t('emptyDisplay'))
  }
  return lines
}

export function toolDetail(name: string, args: Record<string, unknown>, result: unknown, error?: string): string {
  const r = asRecord(result)
  switch (name) {
    case 'execute_sequence':
      return sequenceDetail(r, error)
    case 'read_calculator':
      if (r.shutdown === true && validReadback(r)) return t('readPoweredOff')
      return [...stackLines(r.stack), '', ...displayLines(r.display)].join('\n')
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
    case 'hold_key': {
      const action = t(args.down ? 'hold' : 'release', args.key)
      return [action, r.accepted === false ? t('refused') : '', ...readbackLines(r)].filter(Boolean).join('\n')
    }
    case 'press_keys': {
      const keys = Array.isArray(r.accepted) ? r.accepted : args['keys']
      const list = Array.isArray(keys) ? keys.join(' ') : ''
      const rejected = r['rejected']
      const rejectedList = Array.isArray(rejected) && rejected.length > 0
        ? t('rejected', rejected.join(' '))
        : ''
      return [list, rejectedList, ...readbackLines(r)].filter(Boolean).join('\n')
    }
    case 'enter_number':
    case 'enter_rpn': {
      const target = r.target ?? args.target
      const value = String(args['value'] ?? '')
      const description = target === 'field' ? t('field', value) : target === 'stack' ? t('push', value) : value
      const keys = Array.isArray(r['keys']) ? r['keys'].join(' ') : ''
      return [description, keys, ...readbackLines(r)].filter(Boolean).join('\n')
    }
    case 'read_display_text':
      return typeof r['text'] === 'string' ? r['text'] : t('emptyDisplay')
    case 'read_stack': {
      const objectType = typeof r['objectType'] === 'string' ? r['objectType'] : t('object')
      const text = typeof r['text'] === 'string' ? r['text'] : ''
      return text ? `${objectType}: ${text}` : t('unidentified', objectType)
    }
    case 'read_printer':
      if (!r['available']) return t('printerUnavailable')
      return `${t('printerStats', r.bytes ?? '-', r.lineCount ?? '-', r.graphicsLineCount ?? '-')}\n${typeof r['text'] === 'string' && r['text'] ? r['text'] : t('noText')}`
    case 'get_status':
      return [
        t(r.romLoaded ? 'romLoaded' : 'romMissing'),
        t(r.shutdown ? 'shutdown' : 'powered'),
        ...(typeof r['cpuIdle'] === 'boolean' ? [t(r.cpuIdle ? 'idle' : 'active')] : []),
        `PC: ${String(r['programCounter'] ?? '-')}`,
        t('cycles', r.cycles ?? '-'),
      ].join(' · ')
    case 'get_capabilities':
      return t('model', r.model ?? '-', Array.isArray(r.keys) ? r.keys.length : '-')
    case 'read_display':
      return r['available'] ? t('pixels', r.width ?? '?', r.height ?? '?') : t('missing')
    case 'cancel':
      return r['ok'] === true ? t('cancelled') : t('unconfirmed')
    default:
      return typeof result === 'string' ? result : JSON.stringify(result)
  }
}

export function buildToolRecord(
  id: string,
  name: string,
  args: Record<string, unknown>,
  status: ToolCallRecord['status'],
  result?: unknown,
): ToolCallRecord {
  return {
    id,
    name,
    args,
    status,
    result,
    get title() {
      const summary = asRecord(this.result)
      return name === 'search_hp50g_manual' && summary.format === 'original-v1' ? handbookTitle(summary) : toolTitle(name)
    },
    get detail() {
      if (name === 'execute_sequence') {
        return this.status === 'running' ? '' : toolDetail(name, args, this.result, this.error)
      }
      const original = name === 'search_hp50g_manual' && asRecord(this.result).format === 'original-v1'
      if (this.error && !original) return this.error
      return this.result === undefined ? '' : toolDetail(name, args, this.result)
    },
  }
}
