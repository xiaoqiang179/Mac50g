import { displayLayout, parseDisplayHeader } from './calculator-state.js'
import { requireReady, submitEntry } from './key-readback.js'
import type { MCPToolHandle } from './mcp-client.js'
import type { MCPToolInfo } from './providers/provider.js'

export const NUMBER_ENTRY_TOOL: MCPToolInfo = {
  name: 'enter_number',
  description: '输入一个十进制数并按一次 ENTER，自动核对数值。stack 用于空闲的 RPN/ALG 主界面，field 用于已选中的数值字段，需传选中文字的 x、y。返回实际按键、display 和 matched，主界面另返回 stack。无需自己数零、按负号或再次确认。',
  inputSchema: {
    type: 'object',
    properties: {
      value: { type: 'string', description: '原样十进制字符串，如 "140000"、"-12.50"、".25"，不使用千分位或指数' },
      target: { type: 'string', enum: ['stack', 'field'] },
      x: { type: 'integer', description: 'field 必填，selected=true 文字块的 x' },
      y: { type: 'integer', description: 'field 必填，selected=true 文字块的 y' },
    },
    required: ['value', 'target'],
    additionalProperties: false,
  },
}

const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/
type Layout = NonNullable<ReturnType<typeof displayLayout>>
type Element = Layout['elements'][number]

// 不经 JS 浮点数，保留小数点（区别于整数）和用户输入的每一位。
export function numberKeys(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 100) throw new Error('请传入不超过 100 个字符的十进制字符串')
  const text = value.trim().replace(/^−/, '-')
  if (!decimal.test(text)) throw new Error('仅支持单个十进制数，可含正负号和小数点，不含千分位、指数或运算符')
  const magnitude = text.replace(/^[+-]/, '').replace(/^\./, '0.')
  const keys = Array.from(magnitude, c => c === '.' ? 'decimal' : digits[c.charCodeAt(0) - 48]!)
  if (text.startsWith('-')) keys.push('negate')
  return [...keys, 'enter']
}

// 仅对读回值接受 ROM 的千分位、Unicode 负号和省略的零。
function normalized(value: string): string | undefined {
  let text = value.trim().replace(/^−/, '-')
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(text)) text = text.replaceAll(',', '')
  if (!decimal.test(text)) return undefined
  const [whole, fraction = ''] = text.replace(/^[+-]/, '').split('.')
  const integer = whole!.replace(/^0+/, '') || '0'
  const tail = fraction.replace(/0+$/, '')
  const sign = text.startsWith('-') && (integer !== '0' || tail) ? '-' : ''
  return sign + integer + (tail ? '.' + tail : '')
}

// 编辑光标会闪烁。即使光标不可见，也要识别从最左端开始的标准字号编辑行。
function hasDraft(layout: Layout): boolean {
  return layout.elements.some(e => !e.key && e.x === 0 && e.y === layout.height - 16 && e.height === 8)
}

function fieldAt(layout: Layout | undefined, x: unknown, y: unknown): Element {
  if (layout && hasDraft(layout)) throw new Error('已有未提交的输入，未录入数值')
  const selected = layout?.elements.filter(e => !e.key && e.selected === true) ?? []
  const field = selected[0]
  if (!field || selected.length !== 1 || field.x !== x || field.y !== y) {
    throw new Error('选中项已变化或不明确，请核对 selected=true 文字块的 x、y 后再录入')
  }
  if (normalized(field.text) === undefined) throw new Error('当前选中项无法确认为数值字段，未录入')
  return field
}

function readField(display: unknown, field: Element): string | undefined {
  // ENTER 通常会移动焦点，必须读原位置。小字表单的标签可能与数值合成一个文字块。
  const layout = displayLayout(display)
  if (!layout || hasDraft(layout)) return undefined
  const row = layout.elements.filter(e => !e.key && e.y === field.y)
  for (const e of row) {
    if (e.x === field.x) return e.text
    const colon = e.text.lastIndexOf(':')
    if (colon >= 0 && e.x < field.x && e.x + e.width > field.x &&
        e.x + (colon + 1) * (e.height === 6 ? 4 : 6) === field.x) {
      return e.text.slice(colon + 1)
    }
  }
  return undefined
}

function checkStack(text: string, layout: Layout | undefined, rpnOnly: boolean) {
  const { mode } = parseDisplayHeader(text)
  const body = text.split('\nF1:')[0]!.trimEnd()
  // 主栈下的软键菜单可以更换。以最后一层或 ALG 历史行区分主界面与未提交的编辑行。
  const ready = mode === 'RPN'
    ? /^1:/.test(body.split('\n').at(-1) ?? '')
    : mode === 'ALG' && !rpnOnly && /\n\{[^\n]*\}/.test(body) && layout && !hasDraft(layout)
  if (!ready || layout?.elements.some(e => !e.key && (e.selected || e.inverted))) {
    throw new Error('需要空闲主界面。请核对模式、弹窗或未提交的输入，未录入数值')
  }
}

export async function enterNumber(
  mcp: MCPToolHandle, args: Record<string, unknown>, progress: string[], settleMs: number,
  signal?: AbortSignal, rpnOnly = false,
) {
  const { value, target, x, y } = args
  if (Object.keys(args).some(k => !['value', 'target', 'x', 'y'].includes(k)) ||
      (target !== 'stack' && target !== 'field') ||
      (target === 'field' ? !Number.isInteger(x) || !Number.isInteger(y) : x !== undefined || y !== undefined)) {
    throw new Error('请指定 target 为 stack 或 field，仅 field 需要选中文字的整数坐标 x、y')
  }
  const keys = numberKeys(value)
  const status = await requireReady(mcp, signal)
  const before = await mcp.callTool('read_display_text', {}, signal) as {
    available?: boolean; text?: string; stackSummary?: string
  }
  const text = before?.text
  if (!text || before.available === false || before.stackSummary ||
      /\bPRG\b|\bPR\(/.test(text.split('\n')[0]!) || /◄\s*$/m.test(text)) {
    throw new Error('屏幕不明确或已有未提交的输入，未录入数值')
  }
  const layout = displayLayout(before)
  const field = target === 'field' ? fieldAt(layout, x, y) : undefined
  if (!field) checkStack(text, layout, rpnOnly)
  // ROM 在短间隔下会合并连续同键。独立验证 150 ms 起始间隔、60 ms 保持。
  const result = await submitEntry(mcp, keys, progress, settleMs, !field, signal, 150)
  const stack = result.stack as { available?: boolean; text?: string; depth?: number } | undefined
  const grew = status.stackDepthValid !== false &&
    (stack?.depth === undefined || status.stackDepth === undefined || stack.depth > status.stackDepth)
  const observed = field ? readField(result.display, field) : stack?.available && grew ? stack.text : undefined
  const actual = typeof observed === 'string' ? normalized(observed) : undefined
  const matched = actual === undefined ? null : actual === normalized(String(value))
  return { ...result, target, value, ...(field ? { x, y } : {}), observed, matched }
}
