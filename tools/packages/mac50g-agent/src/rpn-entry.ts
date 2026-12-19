import { enterNumber } from './number-entry.js'
import { requireReady, submitEntry } from './key-readback.js'
import type { MCPToolHandle } from './mcp-client.js'

// 每个字母使用一次 ALPHA，映射取自 HP 50g 键帽。
const letters = [
  'soft1', 'soft2', 'soft3', 'soft4', 'soft5', 'soft6',
  'apps', 'mode', 'toolbox', 'variables', 'store', 'next',
  'history', 'evaluate', 'quote', 'symbolic', 'power', 'squareRoot',
  'sine', 'cosine', 'tangent', 'exponent', 'negate', 'variable', 'reciprocal', 'divide',
]
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

export function entryKeys(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 100) {
    throw new Error('enter_rpn 需要不超过 100 个字符的一项 RPN 输入')
  }
  const text = value.trim()
  if (/^[A-Z][A-Z0-9]{0,23}$/.test(text)) {
    const keys = [...text].flatMap(char => /[A-Z]/.test(char)
      ? ['alpha', letters[char.charCodeAt(0) - 65]!]
      : [digits[Number(char)]!])
    return [...keys, 'enter']
  }
  const list = /^\{\s*(\d+(?:\s+\d+)*)\s*\}$/.exec(text)
  if (!list) {
    throw new Error('enter_rpn 仅支持十进制数、非负整数列表或大写字母数字命令')
  }
  const numberText = list[1]!.replace(/\s+/g, ' ')
  const keys = [...numberText].map(char => char === ' ' ? 'space' : digits[Number(char)]!)
  // 左 Shift 的单次 tap + ADD 在 RPN 中插入配对列表括号；ENTER 自动结束。
  return ['leftShift', 'add', ...keys, 'enter']
}

export async function enterRPN(
  mcp: MCPToolHandle,
  value: unknown,
  progress: string[],
  settleMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  if (typeof value === 'string' && /^[+−.0-9-]/.test(value.trim())) {
    return enterNumber(mcp, { value, target: 'stack' }, progress, settleMs, signal, true)
  }
  const keys = entryKeys(value)
  await requireReady(mcp, signal)
  const before = await mcp.callTool('read_display_text', {}, signal) as { available?: boolean; text?: string }
  const lines = before.text?.split('\n') ?? []
  if (before.available === false || /\bALG\b|\bPR\(/.test(lines[0] ?? '') ||
      !lines.some(line => line.includes('F1: EDIT') && line.includes('F2: VIEW') &&
        line.includes('F5: PURGE') && line.includes('F6: CLEAR'))) {
    throw new Error('enter_rpn 需要 RPN 主栈，当前界面请先读屏确认并返回主栈')
  }
  return submitEntry(mcp, keys, progress, Math.max(200, settleMs), true, signal)
}
