import { sleep, throwIfAborted } from './abort.js'
import type { MCPToolHandle } from './mcp-client.js'
import { enrichStackResult } from './stack-formula.js'
import type { MCPToolInfo } from './providers/provider.js'

// 每个字母使用一次 ALPHA，映射取自 HP 50g 键帽。
const letters = [
  'soft1', 'soft2', 'soft3', 'soft4', 'soft5', 'soft6',
  'apps', 'mode', 'toolbox', 'variables', 'store', 'next',
  'history', 'evaluate', 'quote', 'symbolic', 'power', 'squareRoot',
  'sine', 'cosine', 'tangent', 'exponent', 'negate', 'variable', 'reciprocal', 'divide',
]
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

export const RPN_ENTRY_TOOL: MCPToolInfo = {
  name: 'enter_rpn',
  description: '在已开机、无未完成输入的 RPN 主栈中录入一个非负整数、整数列表（如 {10 10}）或大写字母数字命令（如 RANM、RANK），按 ENTER 执行后返回真实屏幕和栈顶。自动处理 ALPHA、列表括号与按键组合；每次只录入一项，根据读回决定下一项。',
  inputSchema: {
    type: 'object',
    properties: { value: { type: 'string', description: '单个整数、空格分隔的整数列表或一个命令名' } },
    required: ['value'],
    additionalProperties: false,
  },
}

function entryKeys(value: unknown): string[] {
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
  if (!list && !/^\d+$/.test(text)) {
    throw new Error('enter_rpn 仅支持非负整数、整数列表或大写字母数字命令')
  }
  const numberText = list ? list[1]!.replace(/\s+/g, ' ') : text
  const keys = [...numberText].map(char => char === ' ' ? 'space' : digits[Number(char)]!)
  // 左 Shift 的单次 tap + ADD 在 RPN 中插入配对列表括号；ENTER 自动结束。
  return [...(list ? ['leftShift', 'add'] : []), ...keys, 'enter']
}

interface KeyResponse {
  accepted?: string[]
  cancelled?: boolean
}

interface StatusResponse {
  shutdown?: boolean
  cpuIdle?: boolean
  keyboardPending?: boolean
}

async function waitForIdle(mcp: MCPToolHandle, signal?: AbortSignal): Promise<StatusResponse> {
  const deadline = Date.now() + 60_000
  while (true) {
    throwIfAborted(signal)
    const status = await mcp.callTool('get_status', {}, signal) as StatusResponse
    if (status.shutdown || (status.cpuIdle !== false && status.keyboardPending !== true) ||
        Date.now() >= deadline) return status
    await sleep(150, signal)
  }
}

export async function enterRPN(
  mcp: MCPToolHandle,
  value: unknown,
  progress: string[],
  settleMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const keys = entryKeys(value)
  throwIfAborted(signal)
  const status = await waitForIdle(mcp, signal)
  if (status.shutdown === true) throw new Error('计算器已关机，请按 on 开机后再录入')
  if (status.cpuIdle === undefined || status.keyboardPending === undefined) {
    throw new Error('当前计算器控制接口未提供完整的运行状态，请更新宿主')
  }
  if (!status.cpuIdle || status.keyboardPending) throw new Error('计算器仍在运行或有按键等待，请等待后再录入')
  const before = await mcp.callTool('read_display_text', {}, signal) as { available?: boolean; text?: string }
  const lines = before.text?.split('\n') ?? []
  if (before.available === false || /\bALG\b|\bPR\(/.test(lines[0] ?? '') ||
      !lines.some(line => line.includes('F1: EDIT') && line.includes('F2: VIEW') &&
        line.includes('F5: PURGE') && line.includes('F6: CLEAR'))) {
    throw new Error('enter_rpn 需要 RPN 主栈，当前界面请先读屏确认并返回主栈')
  }
  const result = await mcp.callTool('press_keys', { keys }, signal) as KeyResponse
  const accepted = result.accepted ?? []
  progress.push(...accepted)
  if (result.cancelled || accepted.length !== keys.length || accepted.some((key, index) => key !== keys[index])) {
    throw new Error('按键序列未完整送入计算器')
  }
  // press_keys 返回已入队的按键，最后一键仍需等待 ROM 完成后才能读回。
  await sleep(Math.max(200, settleMs), signal)
  const after = await waitForIdle(mcp, signal)
  if (!after.cpuIdle || after.keyboardPending || after.shutdown) {
    return { keys: accepted, pending: !after.shutdown, status: after }
  }
  const display = await mcp.callTool('read_display_text', {}, signal)
  const stack = enrichStackResult(await mcp.callTool('read_stack', { level: 1 }, signal))
  return { keys: accepted, display, stack }
}
