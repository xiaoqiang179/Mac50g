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
  .describe("If you hold the input lock, pass the token returned by lock_input. Omit it when input is unlocked.");
export const readStackSnapshotSchema = z.object({ token: inputToken }).strict();
export const cancelSchema = z.object({
  token: inputToken,
  stopInput: z.boolean().optional()
    .describe("Only the lock owner may set this to true. Cancel pending keys and block further writes with this token. Readback and unlock remain available."),
}).strict();
export const readPrinterSchema = emptySchema;
export const lockInputSchema = z.object({
  ttlMs: z.number().int().min(0).max(3_600_000).optional()
    .describe("Milliseconds until the lock expires automatically. Omit or pass 0 for the host default of 180 seconds."),
}).strict();
export const unlockInputSchema = z.object({
  token: z.string().min(1).describe("Token returned by lock_input. A mismatch leaves the lock in place."),
}).strict();

export const pressKeysSchema = z.object({
  token: inputToken,
  sessionID: z.string().uuid().optional()
    .describe("Pass the snapshot's sessionID with the token. The host checks the ROM session before queuing each key."),
  writeID: z.string().uuid().optional()
    .describe("ID of a locked batch for local verification if its receipt is lost. Requires sessionID."),
  checkpoints: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(255).optional()
    .describe("Local verification digests between taps. Requires a locked, versioned batch."),
  keys: z
    .array(z.string())
    .min(1)
    .max(256)
    .describe("Sequence of case-sensitive HP 50g key names from get_capabilities().keys."),
  intervalMs: z
    .number()
    .int()
    .min(0)
    .max(5000)
    .optional()
    .default(80)
    .describe("Milliseconds between taps, including repeats. Defaults to 80 in wall time. " +
      "With writeID the host extends this interval below 1× to preserve the gap in calculator time."),
  holdMs: z
    .number()
    .int()
    .min(0)
    .max(2000)
    .optional()
    .default(60)
    .describe(
      "Hold each key for this many milliseconds of calculator time (default 60). " +
        "At 1× this equals wall-clock time. At N× the wall-clock duration is divided by N to avoid unintended repeats.",
    ),
});

export const holdKeySchema = z.object({
  token: inputToken,
  key: z
    .string()
    .min(1)
    .describe("Case-sensitive HP 50g key name from get_capabilities().keys."),
  down: z
    .boolean()
    .describe("Set true to hold until explicitly released or cancelled with cancel. Set false to release the key."),
});

export const readStackSchema = z.object({
  level: z
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .describe("Stack level, starting at 1 for the top of the stack."),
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
      "Get the emulator model, LCD dimensions, 51 key names and available tools. " +
      "Call this first for the authoritative list of case-sensitive key names.",
    schema: getCapabilitiesSchema,
  },
  {
    name: "get_status",
    description:
      "Check ROM loading, power, CPU idle state, queued or active taps, program counter, cycle count and stack depth. " +
      "When shutdown=true the calculator and screen are off. Press on to wake it. " +
      "After a long calculation, wait for cpuIdle=true and keyboardPending=false before reading the stack.",
    schema: getStatusSchema,
  },
  {
    name: "press_keys",
    description:
      "Send a sequence of taps to the HP 50g RPN calculator. Use case-sensitive key names from get_capabilities. " +
      "intervalMs defaults to 80 wall-clock milliseconds between taps. holdMs defaults to 60 milliseconds of calculator " +
      "time so long presses such as arrow keys behave consistently across speeds. If the session changes, " +
      "cancelled=true and accepted contains only the prefix already queued.",
    schema: pressKeysSchema,
  },
  {
    name: "hold_key",
    description:
      "Hold a key with down=true or release it with down=false. Holding an already held key has no additional effect. " +
      "Keys stay down until released. Hold multiple keys for a chord or use cancel to release all held keys. " +
      "For example, hold_key(leftShift,true) → press_keys([soft1]) → hold_key(leftShift,false).",
    schema: holdKeySchema,
  },
  {
    name: "read_display",
    description:
      "Read the 131×80 LCD framebuffer as base64 pixels, a text bitmap and a PNG image, " +
      "with the same glyph layout elements as read_display_text. Use read_display_text when you need only text.",
    schema: readDisplaySchema,
  },
  {
    name: "read_display_text",
    description:
      "Read LCD text from the header, main area and menu using deterministic glyph matching. " +
      "Each entry in elements includes text, x/y/width/height from the top left, inverted, selected (null if unknown), " +
      "selectionBounds and a soft-key identifier in key where applicable. unrecognizedRegions lists unexplained areas. " +
      "F1–F6 map to soft1–soft6 in order. [空] marks an empty slot and [未识别] marks an unmatched label. " +
      "Takes no arguments. Use read_stack(level) for a specific stack level.",
    schema: readDisplayTextSchema,
  },
  {
    name: "read_stack",
    description:
      "Read the RPL object nibbles at a stack level, with decoded numbers or text when available. Level 1 is the top.",
    schema: readStackSchema,
  },
  {
    name: "read_stack_snapshot",
    description:
      "Read the raw stack, LCD and paper roll in one snapshot, along with sessionID, model, rom and modifiers " +
      "(left shift 1, right shift 2, ALPHA 4). Supply token to verify lock ownership. A valid token sets ownerVerified=true. " +
      "An expired or mismatched token returns an error. available confirms only that all stack objects were read. " +
      "Check the main screen and stability separately. Each entry in levels includes nibbleCount and nibblesBase64, " +
      "starting at level 1 on top. The host sets available=false if busy, if any level is missing or if the stack " +
      "exceeds 256 levels or 262144 nibbles in total. When powered off, available=false. A complete sample with a verified lock then " +
      "includes per-level shutdownIdentities only for checking that the stack survived wake-up. " +
      "display and printer report availability separately. A captured roll up to 1 MiB includes paperID and rawBase64.",
    schema: readStackSnapshotSchema,
  },
  {
    name: "cancel",
    description: "Release the keys held by the assistant and cancel the current key sequence.",
    schema: cancelSchema,
  },
  {
    name: "read_printer",
    description:
      "Read text from the HP 82240B paper roll to verify which lines the HP 50g actually printed. " +
      "Takes no arguments. Returns available, bytes, lineCount, graphicsLineCount and text.",
    schema: readPrinterSchema,
  },
  {
    name: "lock_input",
    description:
      "Lock ordinary keyboard input and return a token. Fails if input is already locked. " +
      "Call unlock_input with the same token when the task ends. Keep lock management under client control and " +
      "do not delegate it to the model.",
    schema: lockInputSchema,
  },
  {
    name: "unlock_input",
    description: "Restore ordinary keyboard input with the token from lock_input. If already unlocked, succeed without changing state.",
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
      if (args.checkpoints !== undefined && (!args.writeID || !Array.isArray(args.checkpoints) ||
          !Array.isArray(args.keys) || args.checkpoints.length !== args.keys.length - 1)) {
        throw new Error("checkpoints require a writeID and one digest per boundary");
      }
      return client.request(
        "press_keys",
        {
          ...owner,
          ...(args.sessionID === undefined ? {} : { sessionID: args.sessionID }),
          ...(args.writeID === undefined ? {} : { writeID: args.writeID }),
          ...(args.checkpoints === undefined ? {} : { checkpoints: args.checkpoints }),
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
        // Only the sidecar supplies this identity. Never forward an ID from tool arguments.
        ...(process.env.MAC50G_CONTROL_TASK_ID && { controlTaskID: process.env.MAC50G_CONTROL_TASK_ID }),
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
          if (closed) throw new Error("MCP connection is closed");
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
