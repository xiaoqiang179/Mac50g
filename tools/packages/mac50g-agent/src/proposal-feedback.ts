import type { MCPToolInfo, ToolCall } from './providers/provider.js';

const proposalHints = {
  expected_one_call: 'The previous reply had no answer or proposed multiple tools.',
  invalid_call_id: 'The tool call identifier was empty or already used. Use a fresh identifier.',
  tool_not_available: 'The requested tool is unavailable in the current state.',
  invalid_tool_arguments: 'Tool arguments must be one complete JSON object matching its schema.',
};
export type ProposalIssue = keyof typeof proposalHints;

// A rejected group has no tool results. Expose only the count and the names
// of offered tools. Never replay provider fields, untrusted names or arguments.
export class ProposalFeedback {
  private consecutive = 0;
  private total = 0;
  hint?: string;

  reset() {
    this.hint = undefined;
    this.consecutive = 0;
  }

  retry(issue: ProposalIssue, tools: MCPToolInfo[], calls: ToolCall[] = []) {
    if (++this.consecutive > 2 || ++this.total > 6) return false;
    const names = tools.map(tool => tool.name);
    const attempted = calls.slice(0, 8).map(call => names.includes(call.name) ? call.name : 'unavailable');
    const detail = calls.length > 1
      ? 'Rejected ' + calls.length + ' simultaneous calls (' + attempted.join(', ') + ').'
      : proposalHints[issue];
    this.hint = 'Protocol error ' + this.consecutive + ' of 2. ' + detail +
      ' None ran. Keep previous confirmed effects. Select ONE tool call in total, then stop and wait for its result. ' +
      'Defer all other calls, including independent searches, to later replies. You may also answer directly. ' +
      'Available tools are ' + names.join(', ') + '.';
    return true;
  }
}
