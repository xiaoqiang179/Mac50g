import { t, translations, type TextKey } from './i18n.js'
import type { ToolCallRecord } from './types.js'

// 把 MCP 工具调用映射为界面可读的标题与详情。按键与读回是 POC 的核心证据，
// 直接展示真实键名、屏幕文字与栈层解码结果。

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export function toolTitle(name: string): string {
  const key = `tool.${name}`
  return Object.hasOwn(translations, key) ? t(key as TextKey) : name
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

export function toolDetail(name: string, args: Record<string, unknown>, result: unknown): string {
  const r = asRecord(result)
  switch (name) {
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
      const original = name === 'search_hp50g_manual' && asRecord(this.result).format === 'original-v1'
      if (this.error && !original) return this.error
      return this.result === undefined ? '' : toolDetail(name, args, this.result)
    },
  }
}
