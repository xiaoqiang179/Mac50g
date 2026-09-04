import type { MCPToolHandle } from './mcp-client.js'
import type { AgentEvent } from './events.js'

export interface ReadBack {
  displayText?: string;
  stack?: { objectType?: string; text?: string };
  verified: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 稳定等待后读回屏幕文字与栈层对象，形成可验证证据。宿主暂无「LCD 已更新」
// 信号，故用固定 settle 等待（POC 级）。读回调用通过 onEvent 暴露为工具事件，
// 让网页前端能把「读取屏幕 / 读取栈」作为可展开的工具卡片展示。
export async function readBack(
  mcp: MCPToolHandle,
  settleMs: number,
  onEvent?: (event: AgentEvent) => void,
): Promise<ReadBack> {
  await sleep(settleMs);

  const displayId = 'readback-display';
  onEvent?.({ type: 'tool_start', id: displayId, name: 'read_display_text', args: {} });
  const display = (await mcp.callTool('read_display_text', {})) as {
    available?: boolean;
    text?: string;
  };
  onEvent?.({ type: 'tool_result', id: displayId, name: 'read_display_text', args: {}, result: display });

  const stackId = 'readback-stack';
  onEvent?.({ type: 'tool_start', id: stackId, name: 'read_stack', args: { level: 1 } });
  const stack = (await mcp.callTool('read_stack', { level: 1 })) as {
    available?: boolean;
    objectType?: string;
    text?: string;
  };
  onEvent?.({ type: 'tool_result', id: stackId, name: 'read_stack', args: { level: 1 }, result: stack });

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
  const keys = args['keys'];
  return Array.isArray(keys)
    ? keys.filter((key): key is string => typeof key === 'string')
    : [];
}
