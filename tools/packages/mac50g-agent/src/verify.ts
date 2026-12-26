import { isDeepStrictEqual } from 'node:util'
import { localText, type Language } from './language.js'
import { isAbortError, sleep, throwIfAborted } from './abort.js'
import { waitForIdle, type Status } from './key-readback.js'
import { parseDisplayHeader } from './calculator-state.js'
import type { MCPToolHandle } from './mcp-client.js'
import { enrichStackResult } from './stack-formula.js'

export interface ReadBack {
  pending?: boolean;
  readbackError?: string;
  environment?: ReturnType<typeof environment>;
  displayText?: string;
  stack?: { objectType?: string; text?: string; formula?: string; latex?: string };
}

interface Display {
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
  language?: Language;
  checkIdle?: boolean;
  timeoutMs?: number;
}

// Publish one stable evidence set. Resample on input, a focus change,
// or an RPL object change between reads.
export async function readBack(
  mcp: MCPToolHandle, settleMs: number, signal?: AbortSignal,
  { checkIdle = true, timeoutMs = 60_000, language }: ReadOptions = {},
): Promise<ReadBack> {
  const text = localText(language).readback;
  throwIfAborted(signal);
  await sleep(settleMs, signal);
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  try {
    do {
      const idle = async () => waitForIdle(mcp, Math.max(0, deadline - Date.now()), signal);
      const status = checkIdle ? await idle() : undefined;
      if (status && (status.keyboardPending || !status.cpuIdle)) return { pending: true };
      if (status?.shutdown) return { readbackError: text.off };
      const display = await mcp.callTool('read_display_text', {}, signal) as Display;
      const raw = await mcp.callTool('read_stack', { level: 1 }, signal);
      if (!status) return evidence(display, raw);
      const after = await idle();
      if (after.keyboardPending || !after.cpuIdle) return { pending: true };
      const current = [display.available, display.text, display.elements, raw, after.stackDepth, after.heldKeys];
      if (isDeepStrictEqual(current, last) && !after.shutdown && status.stackDepth === after.stackDepth) {
        if (!display.available || (display.mainRegionUnrecognizedRatio ?? 0) >= 0.5) {
          return { readbackError: text.display };
        }
        return { ...evidence(display, raw), environment: environment(after, display) };
      }
      last = current;
      await sleep(50, signal);
    } while (Date.now() < deadline);
    return { pending: true };
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    return { readbackError: text.failed };
  }
}

// Independent stack clearing and post-interruption reads return evidence
// without sending model tool events to the UI.
function evidence(display: Display, raw: unknown): ReadBack {
  const rawStack = raw as {
    available?: boolean;
    objectType?: string;
    text?: string;
  };
  // Decode algebraic objects deterministically in the agent so the formula can be checked.
  const stack = enrichStackResult(rawStack) as typeof rawStack & {
    formula?: string;
    latex?: string;
  };

  const displayText = display.available ? display.text : undefined;
  // Omit absent fields to avoid extra undefined keys in the evidence.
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
