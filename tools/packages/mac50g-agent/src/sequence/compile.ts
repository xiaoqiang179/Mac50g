import { SequenceProblem } from './diagnostic.js';
import { AuthorizationDenied, denyClearStack } from '../authorization.js';
import { commandPaths, encodeCommand, type EncodedCommand } from './command.js';
import type { SequenceStep } from './input.js';
import { encodeObject, type EncodedObject } from './object.js';
import type { SequenceReply } from './result.js';
import type { InputGrant } from './source.js';
import { parseSequence, rejected } from './validation.js';

// Record where effects occur. ALPHA and numeric entries spanning steps affect the stack only when complete.
export type Action = { firstStep: number } & (
  | { type: 'push'; object: EncodedObject; index: number }
  | { type: 'cmd'; command: EncodedCommand }
);

export interface CompiledStep {
  step: number;
  op: SequenceStep;
  keys: string[];
  actions: Action[];
  // Track uncommitted raw input across steps. An unchanged user stack alone cannot justify continuing.
  pending?: string[];
}
export interface CompiledSequence { steps: CompiledStep[]; keyCount: number }

type Path = { keys: string[] } & ({ object: EncodedObject } | { command: EncodedCommand });

function paths(grants: readonly InputGrant[]) {
  const choices: Path[] = commandPaths().map(command => ({ command, keys: command.keys }));
  for (const value of new Set(grants.map(g => g.value))) {
    // Require complete key sequences encoded from trusted objects. Splitting arbitrary input on ENTER
    // cannot establish its meaning.
    try {
      const object = encodeObject(value);
      choices.push({ keys: object.keys, object });
    } catch {
      // Raw keys cannot bypass an encoding failure for an approved value. A
      // direct push reports the specific error.
    }
  }
  return choices;
}

const clear = new Set(['CLEAR', 'CLST', 'DROPN']);
const maxKeysPerStep = 256; // Match the MCP press_keys limit. Never split a model step.

export function compileSequence(
  input: unknown, grants: readonly InputGrant[], maxKeys: number,
): CompiledSequence | SequenceReply {
  const parsed = parseSequence(input);
  if ('result' in parsed) return parsed;
  const total = parsed.steps.length;
  if (!Number.isSafeInteger(maxKeys) || maxKeys < 1) return rejected(total, null, 'key_budget', 'noKeys');
  const steps: CompiledStep[] = [];
  // Resume recompiles the prefix and suffix together. Match approved items in
  // order to prevent replays and substitutions.
  let nextInput = 0;
  function take(value: string) {
    if (grants[nextInput]?.value !== value) throw new AuthorizationDenied('unexpectedInput');
    return nextInput++;
  }
  let choices: Path[] | undefined;
  let partial: string[] = [];
  let firstStep = 0;
  let keyCount = 0;
  for (const [i, op] of parsed.steps.entries()) {
    const step = i + 1;
    const actions: Action[] = [];
    let keys: string[];
    try {
      if ('push' in op) {
        const object = encodeObject(op.push);
        keys = object.keys;
        actions.push({ type: 'push', firstStep: step, object, index: take(object.text) });
      } else if ('cmd' in op) {
        if (clear.has(op.cmd)) denyClearStack();
        const command = encodeCommand(op.cmd);
        keys = command.keys;
        actions.push({ type: 'cmd', firstStep: step, command });
      } else {
        keys = op.keys;
        if (keys.length > maxKeysPerStep) return rejected(total, step, 'key_budget', 'stepKeyLimit');
        choices ??= paths(grants);
        for (const key of keys) {
          if (!partial.length) firstStep = step;
          if (key === 'backspace' && partial.at(-1) === 'rightShift') denyClearStack();
          partial.push(key);
          const candidates = choices.filter(p => partial.every((k, j) => p.keys[j] === k));
          if (!candidates.length) throw new SequenceProblem('unknownKeys');
          const matches = candidates.filter(p => p.keys.length === partial.length);
          if (!matches.length) continue;
          // Different spellings can yield identical keys. Use only the current entry on the list.
          const match = matches.find(p => 'command' in p || p.object.text === grants[nextInput]?.value);
          if (!match) throw new AuthorizationDenied('unexpectedKeys');
          if (matches.length !== candidates.length || matches.length > 1 && matches.some(p => 'command' in p)) {
            throw new SequenceProblem('ambiguousKeys');
          }
          if ('command' in match) actions.push({ type: 'cmd', firstStep, command: match.command });
          else actions.push({ type: 'push', firstStep, object: match.object, index: take(match.object.text) });
          partial = [];
        }
        // Later push/cmd steps assume a clean command line. Block residual edits, shift, or ALPHA lock that
        // could change their effects.
        const next = parsed.steps[i + 1];
        if (partial.length && (!next || !('keys' in next))) throw new SequenceProblem('incompleteKeys');
      }
    } catch (error) {
      const code = error instanceof AuthorizationDenied ? 'unauthorized' :
        'cmd' in op ? 'unsupported_command' : 'push' in op ? 'unsupported_object' : 'unsafe_keys';
      return rejected(total, step, code, error instanceof SequenceProblem ? error.diagnostic : 'encodingFailed');
    }
    keyCount += keys.length;
    if (keys.length > maxKeysPerStep || keyCount > maxKeys) return rejected(total, step, 'key_budget', 'keyLimit');
    steps.push({ step, op, keys, actions, ...(partial.length ? { pending: [...partial] } : {}) });
  }
  return { steps, keyCount };
}
