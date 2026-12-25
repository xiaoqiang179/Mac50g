import { randomUUID } from 'node:crypto';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { authorizeSequence } from '../src/sequence/execute.js';
import { sequenceRecordSchema } from '../src/sequence/result.js';
import type { SequenceAuthority } from '../src/sequence/permissions.js';
import { createToolExecutor } from '../src/tool-executor.js';
import { idle, integer, observe, sample } from './sequence-sample.js';

export const operations = [{ push: '2' }, { cmd: 'DUP' }, { cmd: '+' }];
export const capabilities = ['lock_input', 'unlock_input', 'press_keys', 'read_stack_snapshot',
  'cancel', 'get_status', 'read_stack', 'hold_key', 'read_display_text', 'execute_sequence'].map(name => ({ name }));

export async function fixture() {
  const sessionID: string = randomUUID();
  const raw = (...values: number[]) => ({
    ...sample(values.map(integer)), model: 'HP50g', rom: '2.15', ownerVerified: true, modifiers: 0, sessionID,
  });
  const permit: SequenceAuthority = {
    intent: '输入 2 计算', inputs: [{ value: '2', source: { kind: 'user', start: 3, text: '2' } }],
    maxDepth: 10, maxKeys: 50, maxElements: 100,
  };
  const state = { permit, revision: 'round-1', ready: true };
  const frames = [raw(7), raw(2, 7), raw(2, 2, 7), raw(4, 7)];
  const initial = await observe(frames[0]);
  const authorization = () => authorizeSequence(initial, () => state);
  const sequence = authorization();
  const log: { name: string; args: Record<string, unknown> }[] = [];
  const keys: string[] = [];
  const controller = new AbortController();
  let n = 0;
  const serve: MCPToolHandle['callTool'] = async (name, args) => {
    if (name === 'lock_input') return { token: 'local-only', locked: true, ok: true };
    if (name === 'get_status') return idle(frames[n].depth);
    if (name === 'read_stack_snapshot') return frames[n];
    if (name === 'press_keys') {
      n++;
      return { accepted: args.keys, cancelled: false, rejected: [] };
    }
    if (name === 'cancel') return { ok: true, inputStopped: args.stopInput === true };
    if (name === 'unlock_input') return { ok: true, locked: false };
    throw Error('未注册工具');
  };
  const transport = { handle: serve };
  const mcp: MCPToolHandle = {
    listTools: async () => capabilities,
    callTool(name, args, signal) {
      log.push({ name, args });
      return transport.handle(name, args, signal);
    },
    async close() { throw Error('执行器不应关闭共用连接'); },
  };
  const context = { sequence, mcp, keys, vision: true, settleMs: 0, signal: controller.signal as AbortSignal, readTimeoutMs: 800 };
  const registered = createToolExecutor(capabilities, context);
  const press = () => log.filter(c => c.name === 'press_keys').map(c => c.args.keys);
  const run = async (steps: unknown[] = operations, options = {}) => {
    const input = { steps };
    const tool = createToolExecutor(capabilities, { ...context, ...options });
    const reply = await tool.execute({ id: randomUUID(), name: 'execute_sequence', arguments: input });
    return sequenceRecordSchema.parse({ input, reply }).reply.result;
  };
  return { initial, sequence, authorization, state, context, raw, frames, registered, controller, keys,
    log, serve, transport, run, press, count: () => n };
}
