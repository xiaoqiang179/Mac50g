import { throwIfAborted } from './abort.js';
import type { MCPToolHandle } from './mcp-client.js';

// 准备阶段只释放 AI 按键和读取状态，不改变栈。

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

export async function prepareCalculator(
  mcp: MCPToolHandle,
  signal?: AbortSignal,
): Promise<PreparedCalculatorState> {
  throwIfAborted(signal);
  await mcp.callTool('cancel', {}, signal);
  const display = (await mcp.callTool('read_display_text', {}, signal)) as KeyResult;
  const status = (await mcp.callTool('get_status', {}, signal)) as StatusResult;
  const text = display && display.available !== false ? display.text : undefined;
  const layout = displayLayout(display);
  const parsed = text ? parseDisplayHeader(text) : {};
  const stackDepth = typeof status?.stackDepth === 'number' ? status.stackDepth : undefined;
  return {
    cleared: false,
    ...(text !== undefined ? { displayText: text } : {}),
    ...(layout ? { displayLayout: layout } : {}),
    ...(display?.stackSummary ? { stackSummary: display.stackSummary } : {}),
    ...(stackDepth !== undefined ? { stackDepth } : {}),
    ...(typeof status?.shutdown === 'boolean' ? { shutdown: status.shutdown } : {}),
    ...parsed,
  };
}
