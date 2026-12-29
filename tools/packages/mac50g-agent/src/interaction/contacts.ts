import { randomUUID } from 'node:crypto';
import { sleep } from '../abort.js';
import { CalculatorSession } from '../calculator-session.js';
import type { MCPToolHandle } from '../mcp-client.js';
import { checkReceipt } from '../sequence/receipt.js';
import type { Segment } from './input.js';

export async function withLease<T>(client: MCPToolHandle, signal: AbortSignal, work: (tools: MCPToolHandle) => Promise<T>) {
  const session = new CalculatorSession(client, { stopInputOnRelease: true });
  await session.lock(60_000, signal);
  try {
    return await work(session.tools);
  } finally {
    const release = await session.release();
    if (!release?.unlocked || !release.cancelled) throw Error('Foreground release was not confirmed.');
  }
}

type Gesture = Segment['gestures'][number];

async function gesture(tools: MCPToolHandle, action: Gesture, signal: AbortSignal, accepted: string[]) {
  const keys = 'chord' in action ? action.chord : [action.key];
  // The native cancel barrier releases any partial chord on errors and takeover.
  for (const down of [true, false]) {
    for (const key of down ? keys : [...keys].reverse()) {
      const receipt = await tools.callTool('hold_key', { key, down }, signal) as {
        accepted?: boolean; held?: boolean; key?: string; down?: boolean; changed?: boolean;
      };
      if (!receipt.accepted || !receipt.changed || receipt.down !== down || receipt.held !== down || receipt.key !== key) return false;
      if (down) accepted.push(key);
      if (keys.length > 1) await sleep(60, signal);
    }
    if (down) await sleep('ms' in action ? action.ms ?? 60 : 60, signal);
  }
  return true;
}

export async function dispatch(tools: MCPToolHandle, segment: Segment, sessionID: string, accepted: string[], signal: AbortSignal) {
  const taps = segment.gestures.every(g => 'key' in g && !('ms' in g));
  if (!taps) {
    for (const item of segment.gestures) {
      if (!await gesture(tools, item, signal, accepted)) return;
      await sleep(120, signal);
    }
    return { count: segment.gestures.reduce((n, g) => n + ('chord' in g ? g.chord.length : 1), 0) };
  }
  const keys = segment.gestures.map(g => 'key' in g ? g.key : '');
  const writeID = randomUUID();
  const raw = await tools.callTool('press_keys', { keys, sessionID, writeID, holdMs: 60, intervalMs: 180 }, signal);
  const receipt = checkReceipt(raw, keys);
  accepted.push(...receipt.accepted);
  if (receipt.failure?.inputSent === false) return { count: 0 };
  if (receipt.failure) return;
  return { count: keys.length, writeID };
}
