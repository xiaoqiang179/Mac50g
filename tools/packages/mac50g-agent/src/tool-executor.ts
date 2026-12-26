import type { MCPToolInfo, ToolCall } from './providers/provider.js';
import { sequenceTool } from './sequence/input.js';
import type { SequenceAuthorization, SequenceRuntime } from './sequence/execute.js';
import type { SequenceReply } from './sequence/result.js';

interface ToolContext extends SequenceRuntime {
  sequence: SequenceAuthorization | undefined;
}

export function supportsSequence(hostTools: MCPToolInfo[]) {
  const available = new Set(hostTools.map(tool => tool.name));
  return ['get_status', 'lock_input', 'unlock_input', 'cancel', 'read_stack_snapshot', 'press_keys']
    .every(name => available.has(name));
}

// Keep tool discovery and execution closed unless both host support and authorization are present.
export function createToolExecutor(hostTools: MCPToolInfo[], context: ToolContext): {
  tools: MCPToolInfo[];
  execute(call: ToolCall): Promise<SequenceReply>;
} {
  const { sequence } = context;
  const supported = !!sequence && supportsSequence(hostTools);
  return {
    tools: supported ? [sequenceTool] : [],
    async execute(call) {
      if (!supported || call.name !== sequenceTool.name) throw Error('This tool is unavailable for the current turn');
      return sequence.execute(call.arguments, context);
    },
  };
}
