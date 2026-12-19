import { matchesCurve, type Curve } from './planning/plot.js'
import { isDeepStrictEqual } from 'node:util'
import { isAbortError, sleep, throwIfAborted } from './abort.js'
import { waitForIdle, type Status } from './key-readback.js'
import { parseDisplayHeader } from './calculator-state.js'
import type { MCPToolHandle } from './mcp-client.js'
import type { AgentEvent } from './events.js'
import { enrichStackResult } from './stack-formula.js'

export interface ReadBack {
  curve?: Curve;
  pending?: boolean;
  readbackError?: string;
  environment?: ReturnType<typeof environment>;
  displayText?: string;
  stack?: { objectType?: string; text?: string; formula?: string; latex?: string };
}

interface Display {
  pixelsBase64?: string;
  available?: boolean;
  text?: string;
  mainRegionUnrecognizedRatio?: number;
  elements?: { text: string; selected?: boolean; x: number; y: number }[];
}

function environment(status: Status, display: Display) {
  const text = display.available ? display.text ?? '' : '';
  const header = parseDisplayHeader(text);
  const focus = display.elements?.filter(item => item.selected === true) ?? [];
  const visible = text && (display.mainRegionUnrecognizedRatio ?? 0) < 0.5;
  return {
    version: 1, observedAt: Date.now(),
    host: { shutdown: status.shutdown, cpuIdle: status.cpuIdle, keyboardPending: status.keyboardPending,
      stackDepth: status.stackDepthValid === false ? undefined : status.stackDepth, heldKeys: status.heldKeys },
    lcd: visible ? { ...header, focus: focus.length === 1 ? focus[0] : undefined } : undefined,
    modeSource: !visible || !header.mode ? 'unknown' : /\b(RPN|ALG)\b/.test(text.split('\n')[0]) ? 'lcd' : 'inferred',
  };
}

interface ReadOptions {
  checkIdle?: boolean;
  timeoutMs?: number;
  curve?: Curve;
}

// 只发布稳定的一组证据。两次采样之间有输入、焦点移动或 RPL 对象变化就重新观察。
export async function readBack(
  mcp: MCPToolHandle, settleMs: number, onEvent?: (event: AgentEvent) => void,
  signal?: AbortSignal, { checkIdle = true, timeoutMs = 60_000, curve }: ReadOptions = {},
): Promise<ReadBack> {
  throwIfAborted(signal);
  await sleep(settleMs, signal);
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  try {
    do {
      const idle = async () => waitForIdle(mcp, Math.max(0, deadline - Date.now()), signal);
      const status = checkIdle ? await idle() : undefined;
      if (status && (status.keyboardPending || !status.cpuIdle)) return { pending: true };
      if (status?.shutdown) return { readbackError: '计算器已关机' };
      const display = await mcp.callTool(curve ? 'read_display' : 'read_display_text', {}, signal) as Display;
      const raw = await mcp.callTool('read_stack', { level: 1 }, signal);
      if (!status) return publish(display, raw, onEvent);
      const after = await idle();
      if (after.keyboardPending || !after.cpuIdle) return { pending: true };
      const current = [display.available, display.text, display.elements, display.pixelsBase64, raw, after.stackDepth, after.heldKeys];
      if (isDeepStrictEqual(current, last) && !after.shutdown && status.stackDepth === after.stackDepth) {
        if (curve) {
          if (!display.available || !display.text?.includes('TRACE') || !display.pixelsBase64 ||
              !matchesCurve(curve, Buffer.from(display.pixelsBase64, 'base64'))) {
            return { readbackError: 'LCD 图形与原题曲线或坐标范围不符，无法确认绘图。' };
          }
          return { curve, displayText: display.text, environment: environment(after, display) };
        }
        if (!display.available || (display.mainRegionUnrecognizedRatio ?? 0) >= 0.5) {
          return { readbackError: '屏幕不可用或无法辨认，请先核对现场' };
        }
        return { ...publish(display, raw, onEvent), environment: environment(after, display) };
      }
      last = current;
      await sleep(50, signal);
    } while (Date.now() < deadline);
    return { pending: true };
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    return { readbackError: '读回失败，请先重查状态，勿重发按键' };
  }
}

function publish(display: Display, raw: unknown, onEvent?: (event: AgentEvent) => void): ReadBack {
  const displayId = 'readback-display';
  onEvent?.({ type: 'tool_start', id: displayId, name: 'read_display_text', args: {} });
  onEvent?.({ type: 'tool_result', id: displayId, name: 'read_display_text', args: {}, result: display });

  const stackId = 'readback-stack';
  onEvent?.({ type: 'tool_start', id: stackId, name: 'read_stack', args: { level: 1 } });
  const rawStack = raw as {
    available?: boolean;
    objectType?: string;
    text?: string;
  };
  // 代数对象在 agent 侧确定性还原成公式，作为可核对证据。
  const stack = enrichStackResult(rawStack) as typeof rawStack & {
    formula?: string;
    latex?: string;
  };
  onEvent?.({ type: 'tool_result', id: stackId, name: 'read_stack', args: { level: 1 }, result: stack });

  const displayText = display.available ? display.text : undefined;
  // 只在确有值时附加，避免给证据对象添加多余的 undefined 键。
  const stackObj = stack.available
    ? {
        objectType: stack.objectType,
        text: stack.text,
        ...(stack.formula !== undefined ? { formula: stack.formula } : {}),
        ...(stack.latex !== undefined ? { latex: stack.latex } : {}),
      }
    : undefined;
  return { displayText, stack: stackObj };
}

export function extractKeys(args: Record<string, unknown>): string[] {
  const keys = args['keys'];
  return Array.isArray(keys)
    ? keys.filter((key): key is string => typeof key === 'string')
    : [];
}
