import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// ControlSocketClient satisfies this limited host JSON-RPC interface structurally,
// so tests can substitute a fake.
export interface ControlClient {
  request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T>;
}

// Allow extra time for long sequences because press_keys sleeps between keys on the host.
const PRESS_KEYS_TIMEOUT_MS = 120_000;

const emptySchema = z.object({}).strict();

export const getCapabilitiesSchema = emptySchema;
export const getStatusSchema = emptySchema;
export const readDisplaySchema = emptySchema;
export const readDisplayTextSchema = emptySchema;
const inputToken = z.string().min(1).optional()
  .describe("持锁客户端必须传入本次 lock_input 返回的 token，未锁定时省略。");
export const readStackSnapshotSchema = z.object({ token: inputToken }).strict();
export const cancelSchema = z.object({
  token: inputToken,
  stopInput: z.boolean().optional()
    .describe("仅持锁者可设为 true，撤销余键并禁止该令牌继续写入。仍可只读核验并解锁。"),
}).strict();
export const readPrinterSchema = emptySchema;
export const lockInputSchema = z.object({
  ttlMs: z.number().int().min(0).max(3_600_000).optional()
    .describe("锁定毫秒数。省略或 0 使用宿主默认 180 秒，到期自动放开。"),
}).strict();
export const unlockInputSchema = z.object({
  token: z.string().min(1).describe("lock_input 返回的 token。不匹配则保持锁定。"),
}).strict();

export const pressKeysSchema = z.object({
  token: inputToken,
  sessionID: z.string().uuid().optional()
    .describe("与 token 一同传入快照的 sessionID，宿主在每次入队前核对当前 ROM 会话。"),
  writeID: z.string().uuid().optional().describe("持锁批次编号，仅供回执丢失后的本机复核。"),
  keys: z
    .array(z.string())
    .min(1)
    .max(256)
    .describe("HP50g 键名序列（区分大小写，见 get_capabilities().keys）"),
  intervalMs: z
    .number()
    .int()
    .min(0)
    .max(5000)
    .optional()
    .default(80)
    .describe("键间隔墙钟毫秒，默认 80；相邻按键（含连续同键）之间都会等待，避免 ROM 漏键"),
  holdMs: z
    .number()
    .int()
    .min(0)
    .max(2000)
    .optional()
    .default(60)
    .describe(
      "单键保持计算器毫秒，默认 60（倍速无关：1× 下等于墙钟毫秒，" +
        "N× 下墙钟按住时长按 1/N 折算，避免高倍速被当作过长按住而重复输入）",
    ),
});

export const holdKeySchema = z.object({
  token: inputToken,
  key: z
    .string()
    .min(1)
    .describe("HP50g 键名（区分大小写，见 get_capabilities().keys）"),
  down: z
    .boolean()
    .describe("true 按下并保持（直到显式释放或 cancel），false 释放该键"),
});

export const readStackSchema = z.object({
  level: z
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .describe("栈层级，1 为栈顶"),
});

interface ToolSpec {
  name: string;
  description: string;
  schema: z.ZodType;
}

const TOOLS: ToolSpec[] = [
  {
    name: "get_capabilities",
    description:
      "查询模拟器机型、LCD 尺寸、51 个按键键名与可用工具表。" +
      "调用其他工具前先调用本工具获取权威键名（区分大小写）。",
    schema: getCapabilitiesSchema,
  },
  {
    name: "get_status",
    description:
      "查询运行状态：ROM 是否载入、是否已关机（shutdown=true 表示计算器已关机、屏幕关闭，" +
      "按 on 可开机）、CPU 是否休眠等待（cpuIdle）、键盘是否仍有排队或按下的 tap（keyboardPending）、程序计数器、周期数与栈深度。" +
      "长时间计算时等 cpuIdle=true 且 keyboardPending=false 后再读栈。",
    schema: getStatusSchema,
  },
  {
    name: "press_keys",
    description:
      "向 HP 50g 注入按键序列。HP 50g 是 RPN 计算器；keys 为 HP50g 键名数组" +
      "（区分大小写，先调用 get_capabilities 获取）。intervalMs 为键间隔墙钟毫秒" +
      "（默认 80），holdMs 为单键保持计算器毫秒（默认 60，倍速无关；" +
      "高倍速下按住方向键等长按的量与 1× 一致）。会话改变时 cancelled=true，accepted 仅含已入队前缀。",
    schema: pressKeysSchema,
  },
  {
    name: "hold_key",
    description:
      "按住或释放一个按键（不自动释放），用于组合键：例如按住 leftShift 再按 soft1。" +
      "down=true 按下并保持（重复按下幂等），down=false 释放；同时按住多个键即可组成" +
      "和弦。所有按住的键可用 cancel 一键释放。组合键示例：hold_key(leftShift,true) → " +
      "press_keys([soft1]) → hold_key(leftShift,false)。",
    schema: holdKeySchema,
  },
  {
    name: "read_display",
    description:
      "读取当前 LCD 帧缓冲（131×80 像素 base64、文本位图与 PNG 截图）以及与 read_display_text 相同的字形布局 elements。" +
      "仅需屏幕文字时优先用 read_display_text。",
    schema: readDisplaySchema,
  },
  {
    name: "read_display_text",
    description:
      "读取当前 LCD 屏幕文字（确定性字形匹配，含 header、主显示区与菜单）。" +
      "elements 含文字、原屏左上角起算的 x/y/width/height、反显 inverted、选中 selected（null 为未知）、高亮框 selectionBounds 和软键 key。unrecognizedRegions 为未解释区域。" +
      "底部软键按 F1–F6 对应 soft1–soft6，保留 [空] 占位；[未识别] 表示有内容但未匹配。" +
      "本工具不接受任何参数；读取指定栈层用 read_stack(level)。",
    schema: readDisplayTextSchema,
  },
  {
    name: "read_stack",
    description:
      "读取指定栈层的 RPL 对象 nibbles（含可选数值/文本解码）。level 为栈层级（1 为栈顶）。",
    schema: readStackSchema,
  },
  {
    name: "read_stack_snapshot",
    description:
      "一次只读查询返回同一时点的原始栈、LCD 和纸带，以及 sessionID、model、rom 和 modifiers（左移 1、右移 2、ALPHA 4）。" +
      "可带 token 验证当前输入锁，成功时 ownerVerified=true，过期或不匹配时报错。available 仅表示本次完整读到栈对象，" +
      "仍须核对主屏与稳定性。levels 从栈顶 1 起，含 nibbleCount 和 nibblesBase64。" +
      "忙碌、缺层或超过 256 层或合计 262144 个半字节时 available=false。" +
      "关机时 available=false，持锁且完整采样时另有逐层 shutdownIdentities，仅供核对开机前后是否一致。" +
      "display 与 printer 分别标记可用性，纸带不超过 1 MiB 时含 paperID 和 rawBase64。",
    schema: readStackSnapshotSchema,
  },
  {
    name: "cancel",
    description: "释放 AI 按下但尚未释放的按键，取消进行中的按键序列。",
    schema: cancelSchema,
  },
  {
    name: "read_printer",
    description:
      "读取 HP 82240B 打印机纸带当前的文本内容。HP 50g 执行打印命令后可用它确认实际打印了哪些行。" +
      "不接受参数，返回 available、bytes、lineCount、graphicsLineCount 与 text。",
    schema: readPrinterSchema,
  },
  {
    name: "lock_input",
    description:
      "锁定计算器的普通键盘。成功时返回 token；已被锁定时失败。" +
      "任务结束必须用同一个 token 调用 unlock_input。不要把它交给模型自行调用。",
    schema: lockInputSchema,
  },
  {
    name: "unlock_input",
    description: "用 lock_input 返回的 token 放开普通键盘。未锁定时成功且不改变状态。",
    schema: unlockInputSchema,
  },
];

// Map MCP arguments to host JSON-RPC and return the host result independently of the transport.
export async function handleTool(
  client: ControlClient,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const owner = args.token === undefined ? undefined : { token: args.token };
  switch (name) {
    case "get_capabilities":
      return client.request("get_capabilities");
    case "get_status":
      return client.request("get_status");
    case "press_keys":
      if (args.sessionID !== undefined && !owner) throw new Error("sessionID requires token");
      if (args.writeID !== undefined && !args.sessionID) throw new Error("writeID requires sessionID");
      return client.request(
        "press_keys",
        {
          ...owner,
          ...(args.sessionID === undefined ? {} : { sessionID: args.sessionID }),
          ...(args.writeID === undefined ? {} : { writeID: args.writeID }),
          keys: args.keys,
          intervalMs: args.intervalMs ?? 80,
          holdMs: args.holdMs ?? 60,
        },
        PRESS_KEYS_TIMEOUT_MS,
      );
    case "hold_key":
      return client.request("hold_key", { ...owner, key: args.key, down: args.down });
    case "read_display":
      return client.request("read_display");
    case "read_display_text":
      return client.request("read_display_text");
    case "read_stack":
      return client.request("read_stack", { level: args.level });
    case "read_stack_snapshot":
      return client.request("read_stack_snapshot", owner);
    case "read_printer":
      return client.request("read_printer");
    case "cancel":
      // Block further writes only on explicit request to preserve temporary cancellation behavior.
      if (args.stopInput === true) {
        if (!owner) throw new Error("stopInput requires token");
        return client.request("cancel", { ...owner, stopInput: true });
      }
      return client.request("cancel", owner);
    case "lock_input":
      return client.request("lock_input", {
        ...(typeof args.ttlMs === "number" ? { ttlMs: args.ttlMs } : {}),
      });
    case "unlock_input":
      return client.request("unlock_input", { token: args.token });
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

export function registerTools(server: McpServer, client: ControlClient): void {
  // Each host RPC opens a new connection. Return acquired locks only when the entire MCP connection closes.
  const owned = new Set<string>();
  let closed = false;
  async function release(token: string) {
    owned.delete(token);
    try {
      await client.request("unlock_input", { token }, 2_000);
    } catch {
      // Lock expiry covers an unreachable host.
    }
  }
  server.server.onclose = () => {
    closed = true;
    for (const token of owned) void release(token);
  };
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.schema },
      async (args) => {
        try {
          if (closed) throw new Error("MCP 连接已关闭");
          const params = args as Record<string, unknown>;
          const result = await handleTool(client, tool.name, params);
          if (tool.name === "lock_input") {
            const token = (result as { token?: unknown } | undefined)?.token;
            if (typeof token === "string" && token) {
              if (closed) await release(token);
              else owned.add(token);
            }
          } else if (tool.name === "unlock_input" && typeof params.token === "string") {
            owned.delete(params.token);
          }
          return {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return { content: [{ type: "text", text: message }], isError: true };
        }
      },
    );
  }
}
