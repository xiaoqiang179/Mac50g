import { isHP50gKeyName } from '@mac50g/shared';
import { z } from 'zod';
import { throwIfAborted } from './abort.js';
import type { ManualSearchResult } from './assistant.js';
import { denyClearStack, guardInput, type ObjectBinding } from './authorization.js';
import { prepareCalculator } from './calculator-state.js';
import { readAfterKeys } from './key-readback.js';
import type { MCPToolHandle } from './mcp-client.js';
import { enterNumber, numberInput } from './number-entry.js';
import type { MCPToolInfo, ToolCall } from './providers/provider.js';
import { enterRPN } from './rpn-entry.js';
import { enrichStackResult } from './stack-formula.js';
import { sequenceTool } from './sequence/input.js';
import type { SequenceAuthorization } from './sequence/execute.js';

interface ToolContext {
  // 仅由持有现场和本轮许可的控制器开启。不能把旧的写工具一同交给模型。
  sequence?: SequenceAuthorization;
  timeoutMs?: number;
  readTimeoutMs?: number;
  binding?: ObjectBinding;
  mcp: MCPToolHandle;
  intent?: string;
  vision: boolean;
  keys: string[];
  settleMs: number;
  signal?: AbortSignal;
  lookupManual?: (query: string, signal?: AbortSignal) => Promise<ManualSearchResult>;
}

const empty = z.strictObject({});
const key = z.string().refine(isHP50gKeyName, '未知的 HP 50g 键名')
  .describe('区分大小写，见 get_capabilities().keys');
const pressInput = z.strictObject({
  keys: z.array(key).min(1).max(256),
  intervalMs: z.int().min(0).max(5000).optional().describe('键间隔毫秒，默认 80'),
  holdMs: z.int().min(0).max(2000).optional().describe('按住毫秒，默认 60'),
});
const holdInput = z.strictObject({ key, down: z.boolean() });

export function supportsSequence(hostTools: MCPToolInfo[]) {
  const available = new Set(hostTools.map(tool => tool.name));
  return ['get_status', 'lock_input', 'unlock_input', 'cancel', 'read_stack_snapshot', 'press_keys']
    .every(name => available.has(name));
}

// 每次任务独享一张表。注册时同时生成模型参数说明与执行前校验，不按模型传来的名字兜底转发。
export function createToolExecutor(hostTools: MCPToolInfo[], context: ToolContext) {
  const { signal, settleMs, keys, lookupManual } = context;
  if ('sequence' in context) {
    const sequence = context.sequence;
    const supported = !!sequence && supportsSequence(hostTools);
    // 宿主缺少基础能力时也不能回落到裸按键。无效输入返回序列协议的 rejected，保留具体位置。
    return {
      tools: supported ? [sequenceTool] : [],
      async execute(call: ToolCall) {
        if (!supported || call.name !== sequenceTool.name) throw Error('本轮未开放该工具');
        return sequence.execute(call.arguments, context);
      },
    };
  }
  const available = new Set(hostTools.map(tool => tool.name));
  const tools: MCPToolInfo[] = [];
  const handlers = new Map<string, (args: unknown) => Promise<unknown>>();
  const held = new Set<string>();
  const mcp = guardInput(context.mcp, keys, held, context.intent, context.binding);
  const autoRead = ['press_keys', 'get_status', 'read_display_text'].every(name => available.has(name));

  function register<T extends z.ZodObject>(
    name: string, description: string, schema: T, run: (args: z.output<T>) => Promise<unknown>,
  ) {
    const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
    tools.push({ name, description, inputSchema });
    handlers.set(name, args => run(schema.parse(args)));
  }

  async function press(args: z.infer<typeof pressInput>) {
    const response = await mcp.callTool('press_keys', args, signal) as {
      accepted?: string[]; cancelled?: boolean;
    };
    const accepted = response?.accepted;
    if (!Array.isArray(accepted) || !accepted.every((key, i) => key === args.keys[i])) {
      throw new Error('未取得可靠的按键接收记录，请先读回现场。');
    }
    keys.push(...accepted);
    if (!autoRead || !accepted.length || response?.cancelled) return response;
    if (held.size) return { ...response, deferredUntilRelease: true };
    return { ...response, ...await readAfterKeys(mcp, settleMs, false, signal) };
  }

  async function hold(args: z.infer<typeof holdInput>) {
    const response = await mcp.callTool('hold_key', args, signal) as { accepted?: boolean; changed?: boolean };
    if (response?.accepted !== true || response.changed === false) return response;
    keys.push(args.key + (args.down ? '↓' : '↑'));
    if (args.down) held.add(args.key);
    else if (held.delete(args.key) && !held.size && autoRead) {
      return { ...response, ...await readAfterKeys(mcp, settleMs, false, signal) };
    }
    return response;
  }

  // 只开放已知且本次连接提供的操作。会话锁与取消令牌只由宿主管理。
  for (const { name, description = '' } of hostTools) {
    switch (name) {
      case 'get_capabilities':
      case 'get_status':
      case 'read_display_text':
      case 'read_printer':
      case 'read_display':
        if (name !== 'read_display' || context.vision) {
          register(name, description, empty, args => mcp.callTool(name, args, signal));
        }
        break;
      case 'read_stack':
        register(name, description, z.strictObject({ level: z.int().min(1).max(1_000_000) }),
          async args => enrichStackResult(await mcp.callTool(name, args, signal)));
        break;
      case 'press_keys':
        register(name, description + (autoRead
          ? '按键执行后自动返回 display（文字、位置、选中项、软键）。组合键在最后一次 hold_key 释放后读回。'
          : ''), pressInput, press);
        break;
      case 'hold_key':
        register(name, description, holdInput, hold);
        break;
      case 'cancel':
        register(name, description, empty, async () => {
          const result = await mcp.callTool(name, {}, signal);
          held.clear();
          return result;
        });
    }
  }

  function checkEntry() {
    if (held.size) throw new Error('请先释放按住的键，再直接录入');
  }

  if (autoRead && available.has('read_stack')) {
    register('enter_number', '输入一个十进制数并按一次 ENTER，自动核对数值。stack 用于空闲主界面，field 用于选中的数值字段，需传选中文字的 x、y。',
      numberInput, args => {
        checkEntry();
        return enterNumber(mcp, args, keys, settleMs, signal);
      });
    register('enter_rpn', '在空闲 RPN 主栈录入一个十进制数、非负整数列表（如 {10 10}）或大写命令（如 RANM、RANK），自动按 ENTER 并读回屏幕与栈顶。',
      z.strictObject({ value: z.string().trim().min(1).max(100) }), ({ value }) => {
        if (value === 'CLEAR') denyClearStack();
        checkEntry();
        return enterRPN(mcp, value, keys, settleMs, signal);
      });
  }
  if (lookupManual) {
    register('search_hp50g_manual', '通过 SQLite 查找 HP 50g 的操作步骤、菜单名和读回方法。可按当前界面、RPN/ALG 和命令名补查。',
      z.strictObject({ query: z.string().trim().min(1) }), ({ query }) => lookupManual(query, signal));
  }
  register('prepare_calculator', '重新读取计算器状态并释放 AI 仍按住的键。保留栈。',
    z.strictObject({ clearStack: z.boolean().optional() }), async ({ clearStack }) => {
      if (clearStack) denyClearStack();
      const result = await prepareCalculator(mcp, signal);
      held.clear();
      return result;
    });

  async function execute(call: ToolCall) {
    throwIfAborted(signal);
    const handler = handlers.get(call.name);
    if (!handler) throw new Error(`本轮未开放工具 ${call.name}`);
    return handler(call.arguments);
  }
  return { tools, execute };
}
