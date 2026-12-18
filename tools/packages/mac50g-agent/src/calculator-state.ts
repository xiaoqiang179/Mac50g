import { sleep, throwIfAborted } from './abort.js';
import type { MCPToolHandle } from './mcp-client.js';

// 一键规范化计算器状态：释放按住的键、按 on 取消残留菜单/输入、用 rightShift+backspace
// （CLEAR）清空栈，并读回屏幕文字与栈深度。返回头栏中的模式/角度/进制/精确状态，
// 让模型不必在每次新任务开头靠试探按键确认状态。

export interface PreparedCalculatorState {
  cleared: boolean;
  displayText?: string;
  stackDepth?: number;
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
  return {
    mode: /\bALG\b/.test(header) ? 'ALG' : 'RPN',
    angle: /\b(RAD|DEG|GRAD)\b/.exec(header)?.[1],
    base: /\b(HEX|DEC|OCT|BIN)\b/.exec(header)?.[1],
    exact: header.includes('R~') ? false : header.includes('R=') ? true : undefined,
  };
}

type KeyResult = { available?: boolean; text?: string } | undefined;
type StatusResult = { stackDepth?: number } | undefined;

export interface PrepareCalculatorOptions {
  settleMs: number;
  /** 为 true 时执行 ON、ON、右移+退格清栈。缺省仍清栈，产品入口会显式关掉。 */
  clearStack?: boolean;
  signal?: AbortSignal;
  wait?: (ms: number) => Promise<void>;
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
  if (options.clearStack !== false) {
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
  const parsed = text ? parseDisplayHeader(text) : {};
  const stackDepth = typeof status?.stackDepth === 'number' ? status.stackDepth : undefined;
  return {
    cleared: options.clearStack !== false && stackDepth === 0,
    ...(text !== undefined ? { displayText: text } : {}),
    ...(stackDepth !== undefined ? { stackDepth } : {}),
    ...parsed,
  };
}
