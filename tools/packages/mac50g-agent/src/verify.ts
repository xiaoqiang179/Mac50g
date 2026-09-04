import type { MCPToolHandle } from "./mcp-client.js";

export interface ReadBack {
  displayText?: string;
  stack?: { objectType?: string; text?: string };
  verified: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 稳定等待后读回屏幕文字与栈层对象，形成可验证证据。宿主暂无「LCD 已更新」
// 信号，故用固定 settle 等待（POC 级）。
export async function readBack(
  mcp: MCPToolHandle,
  settleMs: number,
): Promise<ReadBack> {
  await sleep(settleMs);
  const display = (await mcp.callTool("read_display_text", {})) as {
    available?: boolean;
    text?: string;
  };
  const stack = (await mcp.callTool("read_stack", { level: 1 })) as {
    available?: boolean;
    objectType?: string;
    text?: string;
  };
  const displayText = display.available ? display.text : undefined;
  const stackObj = stack.available
    ? { objectType: stack.objectType, text: stack.text }
    : undefined;
  const verified = Boolean(
    (displayText && displayText.trim()) ||
      (stackObj && stackObj.text && stackObj.text.trim()),
  );
  return { displayText, stack: stackObj, verified };
}

export function extractKeys(args: Record<string, unknown>): string[] {
  const keys = args["keys"];
  return Array.isArray(keys)
    ? keys.filter((key): key is string => typeof key === "string")
    : [];
}
