import { localText } from './language.js'
import { sleep, throwIfAborted } from './abort.js'
import type { MCPToolHandle } from './mcp-client.js'

// Only these local checks can attest that no input was sent. Never display an arbitrary transport error as a receipt.
export class InputCheckError extends Error {
  constructor(readonly issue: 'noStatus' | 'poweredOff' | 'busy' | 'depth' | 'display' | 'object') {
    super(localText('en').clear[issue])
  }
}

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
      throw new InputCheckError('noStatus')
    }
    if ((!status.keyboardPending && status.cpuIdle) || Date.now() >= deadline) return status
    await sleep(100, signal)
  }
}

export async function requireReady(mcp: MCPToolHandle, signal?: AbortSignal): Promise<Status> {
  const status = await waitForIdle(mcp, 5000, signal)
  if (status.shutdown) throw new InputCheckError('poweredOff')
  if (!status.cpuIdle || status.keyboardPending) throw new InputCheckError('busy')
  return status
}
