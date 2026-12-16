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

export async function prepareCalculator(
  mcp: MCPToolHandle,
  settleMs: number,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<PreparedCalculatorState> {
  const pause = Math.max(settleMs, 0);
  await mcp.callTool('cancel', {});
  await mcp.callTool('press_keys', { keys: ['on'] });
  if (pause) await wait(pause);
  await mcp.callTool('press_keys', { keys: ['on'] });
  if (pause) await wait(pause);
  await mcp.callTool('hold_key', { key: 'rightShift', down: true });
  await mcp.callTool('press_keys', { keys: ['backspace'] });
  if (pause) await wait(pause);
  await mcp.callTool('hold_key', { key: 'rightShift', down: false });
  if (pause) await wait(pause);

  const display = (await mcp.callTool('read_display_text', {})) as KeyResult;
  const status = (await mcp.callTool('get_status', {})) as StatusResult;
  const text = display && display.available !== false ? display.text : undefined;
  const parsed = text ? parseDisplayHeader(text) : {};
  const stackDepth = typeof status?.stackDepth === 'number' ? status.stackDepth : undefined;
  return {
    cleared: stackDepth === 0,
    ...(text !== undefined ? { displayText: text } : {}),
    ...(stackDepth !== undefined ? { stackDepth } : {}),
    ...parsed,
  };
}
