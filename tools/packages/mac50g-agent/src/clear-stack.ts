import { isDeepStrictEqual } from 'node:util';
import { abortable, throwIfAborted } from './abort.js';
import type { AgentResult } from './agent.js';
import { parseDisplayHeader } from './calculator-state.js';
import { requireReady } from './key-readback.js';
import type { MCPToolHandle } from './mcp-client.js';
import { readBack } from './verify.js';

export interface ClearRequest {
  depth: number;
  preview: string[];
  expiresAt: number;
}
export type ConfirmClear = (request: ClearRequest, signal: AbortSignal) => Promise<boolean>;

// Match complete local commands only. A match can request
// confirmation but never approve clearing the stack.
const clearCommands = new Set(['清空栈', '清栈', '清空堆栈', '请清空栈', 'clear stack', 'clear the stack']);

export function requestsClear(intent: string) {
  return clearCommands.has(intent.trim().toLowerCase());
}

async function snapshot(mcp: MCPToolHandle, signal?: AbortSignal) {
  const status = await requireReady(mcp, signal);
  const depth = status.stackDepth;
  if (!status.stackDepthValid || depth === undefined || !Number.isSafeInteger(depth) || depth < 0 ||
      depth > 64 || status.heldKeys?.length) throw new Error('无法核对所有栈层，已停止清栈。');
  const display = await mcp.callTool('read_display_text', {}, signal) as {
    available: boolean; text: string; elements?: { selected?: boolean; key?: string; text: string }[];
  };
  const text = display.text ?? '';
  if (!display.available || parseDisplayHeader(text).mode !== 'RPN' ||
      !/1:[^\n]*\nF1: EDIT.*F5: PURGE.*F6: CLEAR\s*$/.test(text) ||
      display.elements?.some(e => e.selected || (e.key === 'soft6' && e.text.trim() !== 'CLEAR'))) {
    throw new Error('需确认 RPN 主栈及 CLEAR 软键，未发键。');
  }
  const objects: string[] = [];
  const preview: string[] = [];
  for (let level = 1; level <= depth; level++) {
    const item = await mcp.callTool('read_stack', { level }, signal) as {
      available: boolean; depth: number; level: number; nibblesBase64?: string; text?: string; objectType?: string;
    };
    if (!item.available || item.depth !== depth || item.level !== level || !item.nibblesBase64) {
      throw new Error('栈对象不完整，未发键。');
    }
    objects.push(item.nibblesBase64);
    if (level <= 3) preview.push((item.text || item.objectType || '…').slice(0, 60));
  }
  return { text, objects, preview };
}

// Run only as a standalone request under the input lock. Keep this off the model's tool list.
export async function clearStack(
  mcp: MCPToolHandle, confirm: ConfirmClear, signal?: AbortSignal, ttlMs = 30_000,
): Promise<AgentResult> {
  const keys: string[] = [];
  const result = (answer: string, verified = false): AgentResult => ({
    answer, keys, verified, status: verified ? 'verified' : 'failed', readBack: verified,
    mismatch: false, toolCallCount: 0,
  });
  try {
    const before = await snapshot(mcp, signal);
    const depth = before.objects.length;
    if (!depth) return result('当前栈为空，无需操作。', true);
    const timeout = AbortSignal.timeout(ttlMs);
    const approval = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const expiresAt = Date.now() + ttlMs;
    const approved = await abortable(confirm({ depth, preview: [...before.preview], expiresAt }, approval), approval);
    if (!approved) return result('已拒绝清栈，未发键。');
    const current = await snapshot(mcp, approval);
    if (Date.now() >= expiresAt || !isDeepStrictEqual(current, before)) {
      return result('栈或屏幕已变化，确认失效，未发键。');
    }
    throwIfAborted(approval);
    const reply = await mcp.callTool('press_keys', { keys: ['soft6'] }, signal) as { accepted?: string[] };
    keys.push(...(reply.accepted ?? []));
    const after = await readBack(mcp, 200, signal, { timeoutMs: 5000 });
    if (keys.length !== 1 || keys[0] !== 'soft6' || after.environment?.host.stackDepth !== 0) {
      return result('无法确认清栈完成，请核对现场，勿重发。');
    }
    return { ...result('已清空 ' + depth + ' 层，复读栈深为 0。', true), displayText: after.displayText };
  } catch (error) {
    throwIfAborted(signal);
    return result(error instanceof Error && error.name === 'Error' ? error.message : '确认已失效或操作中断，请核对现场。');
  }
}
