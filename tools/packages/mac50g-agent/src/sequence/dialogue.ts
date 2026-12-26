import { z } from 'zod';
import type { MCPToolInfo } from '../providers/provider.js';
import type { SequenceEvidence, SequenceTask } from '../task-verification.js';
import type { SequenceScene } from './preflight.js';
import { MAX_SEQUENCE_STEPS, sequenceTool, sequenceToolAfter } from './input.js';

// Only an isolated controller can inject this. The model can clarify missing
// goals but cannot create grants or switches.
export interface SequenceTrial {
  revision: string;
  ready: boolean;
  task?: SequenceTask;
  // Only the host can attach a clarification to the same pending task.
  // Keep unrelated new questions separate.
  continuation?: boolean;
  // Check ownership of the previously verified level only. This turn must authorize every action again.
  reference?: string;
  // Resume only the approved proposal's original suffix. Keep the Auto-run setting out of checkpoints.
  reviewedSteps?: import('./input.js').SequenceStep[];
  readOnly?: boolean;
  cas?: SequenceScene['cas'];
}

// Trials must reject live providers before external access, including through evaluations, the web, and
// direct runAssistant calls.
export function isTrialProvider(name: string) {
  return ['script', 'mock', 'offline', 'fake'].includes(name);
}

export const finishClaim = z.strictObject({
  // Raw fields verify approved device effects. The model must still check
  // the original request and answer the user.
  values: z.array(z.string().min(1)).max(256)
    .describe('Copy the raw value of each new result from the top down. Exclude preserved levels. ' +
      'For a read-only request, include every level.'),
  prints: z.int().min(0).max(24).describe('Total confirmed prints across all sequences in this task.'),
  checks: z.array(z.strictObject({
    requirement: z.string().trim().min(1).max(8000)
      .describe('One requirement from the request, including any constraint, check or question to answer.'),
    status: z.enum(['met', 'missing', 'uncertain'])
      .describe('Use met for a satisfied requirement, missing for a known omission and uncertain for insufficient evidence. ' +
        'A negative finding can satisfy a request to verify a claim.'),
    evidence: z.array(z.string().min(1).max(24)).max(64)
      .describe('Cite actual receipts from this task. Each met item needs at least one reference. ' +
        'Without evidence, use an empty array and mark the item missing or uncertain.'),
    finding: z.string().trim().min(1).max(2048)
      .describe('State the supported conclusion or specific gap briefly. Omit the reasoning process.'),
  })).min(1).max(64),
  answer: z.string().trim().min(1).max(16384)
    .describe('Answer the original question directly. Give the conclusion first, then the supporting evidence and any omissions. ' +
      'The host inserts measured values for {{sN.M}} and {{fM}}. Do not type the same value again. ' +
      'Refer to objects already shown by name. Use natural language and keep evidence IDs in checks.'),
});
export type FinishClaim = z.infer<typeof finishClaim>;

// A supplement request carries no actions or write permission. Offer it
// once after a verified ordinary review.
export const finishWithSupplement = finishClaim.extend({
  requestSupplement: z.boolean().optional().describe(
    'Set true only if a requested device action is missing and safe to complete. Mark it missing. ' +
    'On the next call, propose only the additional steps for fresh review. If only an explanation or conclusion is missing, ' +
    'answer from existing evidence. State what is complete and what remains in the answer field.'),
}).refine(claim => !claim.requestSupplement || claim.checks.some(item => item.status === 'missing'));

function finishDescription(execution?: SequenceEvidence['execution']) {
  const lines = [
    'Check the full original request and confirmed clarifications item by item. Checking your proposal alone is insufficient. ' +
      'Report all omissions.',
    'Number references from 1. Use final for the final stack, fM for level M in values and lcd for the final display.',
    'sN is step N across the whole task, sN.M is level M after that step, pN is print N and preserved means the entire old stack is intact.',
    'Put bare IDs in evidence. A finding may insert only stack values cited for that item. ' +
      'The answer may use {{fM}} directly for a declared final value.',
    'To insert an intermediate value via {{sN.M}}, cite sN.M in evidence. A step ID sN alone is insufficient. ' +
      'Never cite earlier tasks or unexecuted actions.',
  ];
  // Expose only actual execution facts. Never leak preset goals or reference steps from the authorization.
  if (execution) lines.push(
    'Check action timing separately from output order. For each ordering constraint, cite the actual step numbers of both actions. ' +
      'Mark a violated constraint missing and explain what happened. Never repeat an action to conceal a timing error.',
    'In this verified task summary, the actions field lists what took effect at each step. ' +
      'An empty array means no action completed at that step. ' + JSON.stringify(execution.summary),
  );
  return lines.join('\n');
}

export const question = z.strictObject({ question: z.string().trim().min(1).max(500) });
export const pause = z.strictObject({ reason: z.enum(['manual', 'tutor', 'mixed', 'unsupported', 'cancel']) });
export const read = z.strictObject({});
export const relation = z.strictObject({ action: z.enum(['continue', 'new']) });

function tool(name: string, description: string, schema: z.ZodType): MCPToolInfo {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  return { name, description, inputSchema };
}

interface DialogueState {
  access: 'write' | 'read' | 'none';
  observed: boolean;
  complete: boolean;
  resolving: boolean;
  canRecap: boolean;
  execution?: SequenceEvidence['execution'];
  canSupplement?: boolean;
  completedSteps?: number;
}

// Keep final declarations and clarifications local. Never forward them to
// the device or dispatch them as MCP calls.
export function dialogueTools({ access, observed, complete, resolving, canRecap, execution, canSupplement, completedSteps = 0 }: DialogueState) {
  const tools = [
    tool('ask_user', 'Ask one specific question if required information is missing. Take no action.', question),
    tool('pause_request', 'Pause manual Q&A, guided practice, mixed or unsupported requests. ' +
      'Use cancel when the user cancels a pending task.', pause),
  ];
  if (resolving) {
    tools.push(tool('resolve_turn', 'First decide whether the reply clarifies the pending request (continue) ' +
      'or starts a separate task (new). A new task cannot inherit earlier permission.', relation));
    return tools;
  }
  if (canRecap && !observed && !complete) {
    tools.push(tool('read_recap', 'Show the recorded keys and readback from the last task in this conversation, then stop. ' +
      'This does not query the current device.', read));
  }
  if (access !== 'none' && !observed) {
    tools.push(tool('read_calculator', 'Read the current stack and LCD without changing the calculator.', read));
  }
  if (access === 'write' && !complete && completedSteps < MAX_SEQUENCE_STEPS) {
    tools.push(completedSteps ? sequenceToolAfter(completedSteps) : sequenceTool);
  }
  if (observed) tools.push(tool('finish_task', finishDescription(execution), canSupplement ? finishWithSupplement : finishClaim));
  return tools;
}
