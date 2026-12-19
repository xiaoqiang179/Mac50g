import { throwIfAborted } from './abort.js';
import { requireReady } from './key-readback.js';
import type { MCPToolHandle } from './mcp-client.js';

export class AuthorizationDenied extends Error {}

// 清栈仅由独立的确认流程发起。模型参数、对话历史和用户原话都不能充当绑定现场的批准。
export function denyClearStack(): never {
  throw new AuthorizationDenied('清空栈需要单独确认当前栈和动作。请用户单独发送“清空栈”并在提示中确认，禁止换用其他按键。');
}

interface Display {
  available?: boolean;
  text?: string;
  elements?: { key?: string; text: string }[];
}

async function checkSoft6(mcp: MCPToolHandle, signal?: AbortSignal) {
  await requireReady(mcp, signal);
  const display = await mcp.callTool('read_display_text', {}, signal) as Display;
  const labels = display.elements?.filter(item => item.key === 'soft6').map(item => item.text.trim()) ?? [];
  const text = /\bF6:[ \t]*([^|\n]+)/i.exec(display.text ?? '')?.[1]?.trim();
  if (text) labels.push(text);
  if (labels.some(label => /\bCLEAR\b/i.test(label))) denyClearStack();
  if (display.available === false || !labels.length || labels.some(label => !label || label.startsWith('['))) {
    throw new Error('无法确认 F6 的当前功能，请先核对软菜单。');
  }
}

// 覆盖逐字 ALPHA、锁定 ALPHA 和分批输入。只匹配 CLEAR 的字母键位，不在此模拟 ROM。
const clearLetters = ['soft3', 'next', 'soft5', 'soft1', 'squareRoot'];

function matchesClear(keys: string[]): boolean {
  let index = clearLetters.length - 1;
  for (let i = keys.length - 1; i >= 0; i--) {
    const key = keys[i];
    if (key === 'alpha' || key === 'alpha↓') continue;
    if (key.replace(/↓$/, '') !== clearLetters[index]) return false;
    if (--index < 0) return true;
  }
  return false;
}

async function checkBatch(
  mcp: MCPToolHandle, batch: string[], history: string[], held: ReadonlySet<string>, signal?: AbortSignal,
) {
  if (!batch.some(key => key === 'backspace' || key === 'soft6' || key === 'squareRoot')) return;
  const recent = history.filter(key => !key.endsWith('↑'));
  const modifiers = ['alpha', 'leftShift', 'rightShift'];
  for (const [index, key] of batch.entries()) {
    const previous = recent.at(-1)?.replace(/↓$/, '');
    if (key === 'backspace' && (previous === 'rightShift' || held.has('rightShift'))) denyClearStack();
    const modified = modifiers.some(modifier => held.has(modifier) || batch[index - 1] === modifier);
    if (key === 'soft6' && !modified) {
      // 前面的按键可能切换菜单。不能用发键前的旧标签批准后面的 F6。
      if (index > 0) throw new Error('请将 F6 单独发送，以便确认软键功能。');
      await checkSoft6(mcp, signal);
    }
    recent.push(key);
    if (key === 'squareRoot' && matchesClear(recent)) denyClearStack();
  }
}

// 高层录入和原始按键共用这一道检查，整批通过后才交给 MCP。抬键和取消始终可用。
export function guardInput(mcp: MCPToolHandle, history: string[], held: ReadonlySet<string>): MCPToolHandle {
  return {
    listTools: signal => mcp.listTools(signal),
    close: () => mcp.close(),
    async callTool(name, args, signal) {
      if (name === 'press_keys') await checkBatch(mcp, args.keys as string[], history, held, signal);
      if (name === 'hold_key' && args.down) await checkBatch(mcp, [String(args.key)], history, held, signal);
      throwIfAborted(signal);
      return mcp.callTool(name, args, signal);
    },
  };
}
