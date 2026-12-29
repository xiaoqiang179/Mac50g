import { proposalIdentity, type ModelProposalError } from '../providers/models.js';
import type { ContentPart, MCPToolInfo, ToolCall } from '../providers/provider.js';

type Failure = ModelProposalError['issue'] | 'private_answer' | 'tool_rejected';

// The model receives the original receipt. Compare only stable observations
// locally so a new elapsed time or diagnostic counter cannot simulate progress.
function receipt(content: string | ContentPart[]) {
  const text = typeof content === 'string' ? content : content.find(part => part.type === 'text')?.text;
  if (!text) return;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const { budget, usage, repeated, ...facts } = parsed;
    return facts;
  } catch { return; } // Manual excerpts can consist of free text.
}

// A retry needs new evidence, a different proposal or different capabilities.
// Retain failures across alternating rejections. Repeated reads by themselves
// never stop exploration, and an accepted action can change hidden state.
export class InteractionProgress {
  private readonly failures = new Set<string>();
  private readonly observations = new Set<string>();
  feedback = '';

  reject(issue: Failure, tools: MCPToolInfo[], identity?: string, diagnostic?: string): boolean {
    const names = tools.map(tool => tool.name).sort();
    const key = JSON.stringify([issue, identity, names]);
    if (this.failures.has(key)) return false;
    this.failures.add(key);
    let reason = 'This proposal sent no input. Check the argument schema and choose one available tool.';
    if (issue === 'private_answer') reason = 'The private answer is withheld. Return to the foreground or ask for help.';
    if (issue === 'tool_rejected') reason = 'Check the latest tool receipt before revising the proposal.';
    this.feedback = [
      reason, diagnostic, 'Issue: ' + issue + '. Available tools: ' + names.join(', ') + '.',
      'Change the proposal, inspect current evidence, ask for clarification or explain the blocker.',
      'Distinct rejected proposals since the last new observation: ' + this.failures.size + '.',
    ].filter(Boolean).join('\n');
    return true;
  }

  observe(action: ToolCall, content: string | ContentPart[], tools: MCPToolInfo[]): boolean {
    const facts = receipt(content);
    const observation = proposalIdentity(action.name, facts ?? content);
    if (facts?.error && facts.inputSent !== true) {
      const proposal = proposalIdentity(action.name, action.arguments);
      return this.reject('tool_rejected', tools, proposal + observation);
    }
    this.feedback = '';
    if (facts?.inputSent === true) this.observations.clear();
    if (!this.observations.has(observation)) {
      this.observations.add(observation);
      this.failures.clear();
    }
    return true;
  }
}
