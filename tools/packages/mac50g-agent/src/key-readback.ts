import { sleep, throwIfAborted } from './abort.js'
import type { MCPToolHandle } from './mcp-client.js'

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

// A successful send only queues the tap. Wait for the final release
// even if the LCD goes dark during wake-up.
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
