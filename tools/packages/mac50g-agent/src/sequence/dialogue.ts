import { z } from 'zod';
import type { MCPToolInfo } from '../providers/provider.js';
import type { SequenceTask } from '../task-verification.js';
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
  canSupplement?: boolean;
  completedSteps?: number;
}

// Clarification and control tools never reach the device.
export function dialogueTools({ access, observed, complete, resolving, canRecap, canSupplement, completedSteps = 0 }: DialogueState) {
  if (complete && access === 'write') {
    return canSupplement && completedSteps < MAX_SEQUENCE_STEPS ? [sequenceToolAfter(completedSteps)] : [];
  }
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
  if (access === 'write' && completedSteps < MAX_SEQUENCE_STEPS) {
    tools.push(completedSteps ? sequenceToolAfter(completedSteps) : sequenceTool);
  }
  return tools;
}
