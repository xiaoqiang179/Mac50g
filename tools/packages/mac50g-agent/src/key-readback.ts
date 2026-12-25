import { isAbortError, sleep, throwIfAborted } from './abort.js'
import type { MCPToolHandle } from './mcp-client.js'
import { enrichStackResult } from './stack-formula.js'

export interface Status {
  romLoaded?: boolean
  inputLocked?: boolean
  heldKeys?: string[]
  shutdown?: boolean
  cpuIdle?: boolean
  keyboardPending?: boolean
  stackDepth?: number
  stackDepthValid?: boolean
}

export function idleOff(status: Status, locked = true) {
  return status.romLoaded === true && status.inputLocked === locked && status.shutdown === true &&
    status.cpuIdle === true && status.keyboardPending === false && Array.isArray(status.heldKeys) &&
    status.heldKeys.length === 0 && status.stackDepthValid === true && typeof status.stackDepth === 'number' &&
    Number.isSafeInteger(status.stackDepth) && status.stackDepth >= 0
}

interface Readback {
  display?: unknown
  stack?: unknown
  status?: Status
  pending?: boolean
  readbackError?: string
}

// 发送成功只说明 tap 已入队。唤醒过程中即使 LCD 暂时关闭，也必须等最后一键释放。
export async function waitForIdle(mcp: MCPToolHandle, timeoutMs: number, signal?: AbortSignal): Promise<Status> {
  const deadline = Date.now() + timeoutMs
  while (true) {
    throwIfAborted(signal)
    const status = await mcp.callTool('get_status', {}, signal) as Status
    if (typeof status.cpuIdle !== 'boolean' || typeof status.keyboardPending !== 'boolean') {
      throw new Error('宿主未提供 CPU 和键盘状态，无法确认执行完成')
    }
    if ((!status.keyboardPending && status.cpuIdle) || Date.now() >= deadline) return status
    await sleep(100, signal)
  }
}

export async function requireReady(mcp: MCPToolHandle, signal?: AbortSignal): Promise<Status> {
  const status = await waitForIdle(mcp, 5000, signal)
  if (status.shutdown) throw new Error('计算器已关机，请按 on 开机后再录入')
  if (!status.cpuIdle || status.keyboardPending) throw new Error('计算器仍在运行或有按键等待，未录入')
  return status
}

// 读回失败与按键失败必须分开，避免模型因读屏异常重发已经生效的输入。
export async function readAfterKeys(
  mcp: MCPToolHandle, settleMs: number, includeStack: boolean, signal?: AbortSignal,
): Promise<Readback> {
  const result: Readback = {}
  try {
    await sleep(settleMs, signal)
    const status = await waitForIdle(mcp, includeStack ? 60_000 : 5000, signal)
    if (!status.cpuIdle || status.keyboardPending) return { pending: true, status }
    if (status.shutdown) result.status = status
    const display = await mcp.callTool('read_display_text', {}, signal) as { available?: boolean }
    result.display = display
    if (!display || display.available === false) result.readbackError = '按键已发送，屏幕暂不可用，请勿重复按键'
    if (includeStack && !status.shutdown) {
      result.stack = enrichStackResult(await mcp.callTool('read_stack', { level: 1 }, signal))
    }
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error
    result.readbackError = '按键已发送，读回失败，请先核对状态，勿重发。' +
      (error instanceof Error ? error.message : String(error))
  }
  return result
}

export async function submitEntry(
  mcp: MCPToolHandle, keys: string[], progress: string[], settleMs: number,
  includeStack: boolean, signal?: AbortSignal, intervalMs?: number,
) {
  throwIfAborted(signal)
  const args = intervalMs === undefined ? { keys } : { keys, intervalMs, holdMs: 60 }
  const response = await mcp.callTool('press_keys', args, signal) as { accepted?: string[]; cancelled?: boolean }
  const accepted = response.accepted ?? []
  progress.push(...accepted)
  if (response.cancelled || accepted.length !== keys.length || accepted.some((key, i) => key !== keys[i])) {
    throw new Error(`按键序列未完整送入计算器，已接收 [${accepted.join(' ')}]，请先核对状态`)
  }
  return { keys: accepted, ...await readAfterKeys(mcp, settleMs, includeStack, signal) }
}
