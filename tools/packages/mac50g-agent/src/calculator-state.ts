import { sleep, throwIfAborted } from './abort.js';
import type { MCPToolHandle } from './mcp-client.js';

// 读取计算器状态，并释放 AI 仍按住的键。清栈是破坏性动作，只有 clearStack 为 true 才执行。

export interface PreparedCalculatorState {
  cleared: boolean;
  displayText?: string;
  displayLayout?: DisplayLayout;
  stackSummary?: string;
  stackDepth?: number;
  shutdown?: boolean;
  mode?: 'RPN' | 'ALG';
  angle?: string;
  base?: string;
  exact?: boolean;
}

export interface DisplayHeaderState {
  mode?: 'RPN' | 'ALG';
  angle?: string;
  base?: string;
  exact?: boolean;
}

export function parseDisplayHeader(text: string): DisplayHeaderState {
  const header = text.split('\n')[0] ?? '';
  const angle = /\b(RAD|DEG|GRAD)\b/.exec(header)?.[1];
  const base = /\b(HEX|DEC|OCT|BIN)\b/.exec(header)?.[1];
  // 对话框可能遮住状态栏。只有完整的状态栏才能用缺省标志判断 RPN。
  const mode = /\b(ALG|RPN)\b/.exec(header)?.[1];
  return {
    mode: mode === 'ALG' || mode === 'RPN' ? mode : angle && base ? 'RPN' : undefined,
    angle,
    base,
    exact: /\b[RC]~/.test(header) ? false : /\b[RC]=/.test(header) ? true : undefined,
  };
}

interface LCDBounds { x: number; y: number; width: number; height: number }
interface DisplayLayout {
  width: number;
  height: number;
  elements: (LCDBounds & {
    text: string; inverted: boolean; selected: boolean | null; key?: string; selectionBounds?: LCDBounds;
  })[];
  unrecognizedRegions?: LCDBounds[];
  mainRegionUnrecognizedRatio?: number;
}

type KeyResult = { available?: boolean; text?: string; stackSummary?: string } & Partial<DisplayLayout>;

// 只把原始 LCD 坐标与可读内容传给模型，不混入 Base64 或逐像素位图。
export function displayLayout(result: unknown): DisplayLayout | undefined {
  const display = result as KeyResult | undefined;
  if (!display || display.available === false || !Array.isArray(display.elements) ||
      typeof display.width !== 'number' || typeof display.height !== 'number') return undefined;
  const { width, height, elements, unrecognizedRegions, mainRegionUnrecognizedRatio } = display;
  return { width, height, elements, unrecognizedRegions, mainRegionUnrecognizedRatio };
}
type StatusResult = { stackDepth?: number; shutdown?: boolean } | undefined;

export interface PrepareCalculatorOptions {
  settleMs: number;
  /** 为 true 时按 ON、ON，再用右移+退格清栈。默认不清。 */
  clearStack?: boolean;
  signal?: AbortSignal;
  wait?: (ms: number) => Promise<void>;
}

/** 用户本轮原话是否明确要求清空或重新开始。问句里的“如何清空”不算。 */
export function userAskedToClearStack(intent: string): boolean {
  const text = intent.trim();
  if (/如何|怎么|怎样|为什么|是什么/.test(text)) return false;
  return /(?:清空|清除|清掉|重置).{0,8}(?:栈|计算器)|重新开始|\bclear\b.{0,16}\bstack\b|\breset\b.{0,20}\b(?:stack|calculator)\b/i.test(text);
}

export async function prepareCalculator(
  mcp: MCPToolHandle,
  options: PrepareCalculatorOptions,
): Promise<PreparedCalculatorState> {
  const signal = options.signal;
  const pause = Math.max(options.settleMs, 0);
  const pending = async (ms: number) => {
    if (options.wait) await options.wait(ms);
    else await sleep(ms, signal);
    throwIfAborted(signal);
  };
  throwIfAborted(signal);
  await mcp.callTool('cancel', {}, signal);
  if (options.clearStack === true) {
    await mcp.callTool('press_keys', { keys: ['on'] }, signal);
    if (pause) await pending(pause);
    await mcp.callTool('press_keys', { keys: ['on'] }, signal);
    if (pause) await pending(pause);
    await mcp.callTool('hold_key', { key: 'rightShift', down: true }, signal);
    await mcp.callTool('press_keys', { keys: ['backspace'] }, signal);
    if (pause) await pending(pause);
    await mcp.callTool('hold_key', { key: 'rightShift', down: false }, signal);
    if (pause) await pending(pause);
  }

  const display = (await mcp.callTool('read_display_text', {}, signal)) as KeyResult;
  const status = (await mcp.callTool('get_status', {}, signal)) as StatusResult;
  const text = display && display.available !== false ? display.text : undefined;
  const layout = displayLayout(display);
  const parsed = text ? parseDisplayHeader(text) : {};
  const stackDepth = typeof status?.stackDepth === 'number' ? status.stackDepth : undefined;
  return {
    cleared: options.clearStack === true && stackDepth === 0,
    ...(text !== undefined ? { displayText: text } : {}),
    ...(layout ? { displayLayout: layout } : {}),
    ...(display?.stackSummary ? { stackSummary: display.stackSummary } : {}),
    ...(stackDepth !== undefined ? { stackDepth } : {}),
    ...(typeof status?.shutdown === 'boolean' ? { shutdown: status.shutdown } : {}),
    ...parsed,
  };
}
