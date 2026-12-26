import { commandPaths } from './command.js';
import type { SequenceStep } from './input.js';
import { decodeRawObject } from './raw-object.js';

export interface InputGrant {
  value: string;
}

// Collect proposed inputs for review without deriving rights from the
// request or history. Keep equal entries distinct.
// Raw keys may span steps. Restart after each command or complete object. Full
// compilation rejects unknown or mixed paths.
export function proposedInputs(steps: readonly SequenceStep[]): InputGrant[] {
  const inputs: InputGrant[] = [];
  const commands = steps.some(step => 'keys' in step) ? commandPaths() : [];
  let pending: string[] = [];
  for (const step of steps) {
    if (!('keys' in step)) {
      pending = [];
      if ('push' in step) inputs.push({ value: step.push });
      continue;
    }
    pending = pending.concat(step.keys);
    if (pending.at(-1) === 'enter') {
      const value = decodeRawObject(pending);
      if (value !== undefined) inputs.push({ value });
      pending = [];
    } else if (commands.some(c => c.keys.length === pending.length && c.keys.every((k, i) => pending[i] === k))) {
      pending = [];
    }
  }
  return inputs;
}
