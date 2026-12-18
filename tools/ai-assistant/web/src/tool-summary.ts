import type { ToolCallRecord } from './types.js'

// 把 MCP 工具调用映射为界面可读的标题与详情。按键与读回是 POC 的核心证据，
// 直接展示真实键名、屏幕文字与栈层解码结果。

const TITLES: Record<string, string> = {
  get_capabilities: '获取能力',
  get_status: '读取状态',
  press_keys: '注入按键',
  enter_rpn: '录入 RPN 对象或命令',
  read_display: '读取显示',
  read_display_text: '读取屏幕文字',
  read_stack: '读取栈',
  read_printer: '读取打印机纸带',
  search_hp50g_manual: '查询 HP 50g 手册',
  cancel: '取消',
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export function toolTitle(name: string): string {
  return TITLES[name] ?? name
}

export function toolDetail(name: string, args: Record<string, unknown>, result: unknown): string {
  const r = asRecord(result)
  switch (name) {
    case 'search_hp50g_manual': {
      const passages = Array.isArray(r['results']) ? r['results'].map(asRecord) : []
      return passages.map((passage) => {
        const page = typeof passage['page'] === 'number' ? `PDF 第 ${passage['page']} 页` : ''
        const printed = passage['printed_page'] ? `（手册 ${passage['printed_page']}）` : ''
        const line = passage['start_line'] ? `第 ${passage['start_line']} 行` : ''
        return `${passage['source']} ${page}${printed}${line}\n${passage['text']}`
      }).join('\n\n') || '未找到手册片段'
    }
    case 'press_keys': {
      const keys = args['keys']
      const list = Array.isArray(keys) ? keys.join(' ') : ''
      const rejected = r['rejected']
      const rejectedList = Array.isArray(rejected) && rejected.length > 0
        ? `\n拒绝：${rejected.join(' ')}`
        : ''
      return `${list}${rejectedList}`
    }
    case 'enter_rpn': {
      const stack = asRecord(r['stack'])
      const value = stack['formula'] ?? stack['text']
      const keys = Array.isArray(r['keys']) ? r['keys'].join(' ') : ''
      return [String(args['value'] ?? ''), keys, r['pending'] === true ? '计算器正在执行' : '',
        typeof value === 'string' ? value : ''].filter(Boolean).join('\n')
    }
    case 'read_display_text':
      return typeof r['text'] === 'string' ? r['text'] : '(无屏幕文字)'
    case 'read_stack': {
      const objectType = typeof r['objectType'] === 'string' ? r['objectType'] : '对象'
      const text = typeof r['text'] === 'string' ? r['text'] : ''
      return text ? `${objectType}: ${text}` : `(未识别 ${objectType})`
    }
    case 'read_printer':
      if (!r['available']) return '(打印机不可用)'
      return `字节 ${String(r['bytes'] ?? '-')} · ${String(r['lineCount'] ?? '-')} 行 · 图形 ${String(r['graphicsLineCount'] ?? '-')} 行\n${typeof r['text'] === 'string' && r['text'] ? r['text'] : '(无文本行)'}`
    case 'get_status':
      return [
        `ROM: ${r['romLoaded'] ? '已载入' : '未载入'}`,
        `关机: ${r['shutdown'] ? '是' : '否'}`,
        ...(typeof r['cpuIdle'] === 'boolean' ? [`CPU: ${r['cpuIdle'] ? '空闲' : '运行'}`] : []),
        `PC: ${String(r['programCounter'] ?? '-')}`,
        `周期: ${String(r['cycles'] ?? '-')}`,
      ].join(' · ')
    case 'get_capabilities':
      return `机型: ${String(r['model'] ?? '-')} · 键数: ${Array.isArray(r['keys']) ? r['keys'].length : '-'}`
    case 'read_display':
      return r['available'] ? `${String(r['width'] ?? '?')}×${String(r['height'] ?? '?')} 像素` : '(不可用)'
    case 'cancel':
      return r['ok'] === true ? '已取消' : '(未确认)'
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
    title: toolTitle(name),
    detail: result === undefined ? '' : toolDetail(name, args, result),
  }
}
