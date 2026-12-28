import { isDeepStrictEqual } from 'node:util';
import { parseDisplayHeader } from '../calculator-state.js';
import { commandPaths, encodeCommand } from '../sequence/command.js';
import { hasUserKeyboard } from '../sequence/display.js';
import { requiresCAS } from '../sequence/effects.js';
import { MAX_SEQUENCE_STEPS, parseLiteral } from '../sequence/input.js';
import { matchesTopCopies, type PaperSnapshot } from '../sequence/paper.js';
import { decodeRawObject } from '../sequence/raw-object.js';
import type { SequenceStack } from '../sequence/result.js';
import type { NativeFrame, SandboxEvidence } from './receipt.js';
import type { DeviceAction } from './session.js';

type Operation = { push: string } | { cmd: string };
export interface SandboxApplication {
  steps: Operation[];
  expected: SequenceStack['levels'];
  prints: number;
  angle: string;
}

const paths = commandPaths();

// Recognize complete entries by round trip through the existing encoder. The
// review receives independent typed operations, never the private key stream.
function operations(keys: string[]) {
  const steps: Operation[] = [];
  while (keys.length) {
    const end = keys.indexOf('enter') + 1;
    const value = end && decodeRawObject(keys.slice(0, end));
    if (value) {
      steps.push({ push: value });
      keys = keys.slice(end);
      continue;
    }
    const matches = paths.filter(cmd => cmd.keys.every((key, i) => keys[i] === key));
    if (matches.length === 1) {
      steps.push({ cmd: matches[0].name });
      keys = keys.slice(matches[0].keys.length);
      continue;
    }
    // A binary shortcut can commit a pending scalar. Editing keys such as
    // sign change and backspace cannot establish an implicit entry boundary.
    let split = 1;
    for (; split < keys.length; split++) {
      const binary = paths.find(c => c.keys.length === 1 && c.keys[0] === keys[split] &&
        c.effect === 'compute' && c.inputs === 2);
      if (!binary) continue;
      const scalar = decodeRawObject([...keys.slice(0, split), 'enter']);
      if (!scalar || !['integer', 'real'].includes(parseLiteral(scalar)?.kind ?? '')) return;
      steps.push({ push: scalar }, { cmd: binary.name });
      break;
    }
    if (split === keys.length) return;
    keys = keys.slice(split + 1);
  }
  return steps;
}

const normalize = (s: string) => s.trim().replace(/\s+/gu, ' ').replaceAll('−', '-')
  .replaceAll('×', '*').replaceAll('÷', '/');

// Only a complete, visibly compiled, straight-line body can contribute
// operations. Never enter a program, run EVAL or resolve names on the user's ROM.
function compiledBody(text: string, screen: string): Operation[] | undefined {
  const shown = /(?:^|\n)1:\s*«([^«»]+)»\s*$/u.exec(screen);
  if (!shown || normalize(shown[1]) !== normalize(text)) return;
  try {
    return normalize(text).split(' ').map(token =>
      ['integer', 'real'].includes(parseLiteral(token)?.kind ?? '')
        ? { push: token } : { cmd: encodeCommand(token).name });
  } catch {
    return;
  }
}

function mainStack(raw: NativeFrame) {
  if (!raw.stack || raw.display?.kind !== 'mainStack' || raw.display.modifiers ||
      hasUserKeyboard(raw.display.text)) return;
  const header = parseDisplayHeader(raw.display.text);
  if (header.mode === 'RPN' && header.exact) return header.angle;
}

// A candidate exists only for the current attempt. Keep the protected suffix
// byte-for-byte intact and reject any dependency on pre-existing objects.
export class ApplicationCandidate {
  private base?: string[];
  private last?: string[];
  private angle?: string;
  private steps: Operation[] = [];
  private pending: string[] = [];
  private body?: { source: string; operations: Operation[] };
  private depth = 0;
  private prints = 0;
  private blocked = false;

  record(input: DeviceAction, raw: NativeFrame, evidence: SandboxEvidence,
      previous: PaperSnapshot | undefined, paper: PaperSnapshot) {
    if (this.blocked) return;
    const before = this.prints;
    if (!this.accept(input, raw, evidence.printer?.addedBytes ?? 0)) this.blocked = true;
    const count = this.prints - before;
    if (count && (!previous || !evidence.stack || !matchesTopCopies(previous, paper, evidence.stack, count))) {
      this.blocked = true;
    }
  }

  private accept(input: DeviceAction, raw: NativeFrame, added: number) {
    const angle = mainStack(raw);
    if (!this.base) {
      // Boot and mode selection are setup, with no transferable effects.
      if (added) return false;
      if (angle) {
        this.base = this.last = raw.stack;
        this.angle = angle;
      }
      return true;
    }
    if (!raw.confirmed.length) {
      return !added && (this.pending.length > 0 ||
        angle === this.angle && isDeepStrictEqual(this.last, raw.stack));
    }
    if (raw.confirmed.length !== raw.requested || raw.confirmed.some(g => g.length !== 1) ||
        input.segments?.some(s => s.gestures.some(g => 'ms' in g || 'chord' in g))) return false;
    const keys = raw.confirmed.flat();
    let next: Operation[] | undefined;
    if (this.body) {
      // The native witness binds the submitted program to what actually ran.
      const operand = raw.evaluation;
      if (keys.length !== 1 || keys[0] !== 'evaluate' || !operand?.body ||
          operand.depth + 1 !== this.last?.length || normalize(operand.body) !== this.body.source) return false;
      next = this.body.operations;
      this.body = undefined;
    } else if (input.action === 'program') {
      if (this.pending.length || input.operation !== 'enter' || !input.text || added ||
          angle !== this.angle || !isDeepStrictEqual(raw.stack?.slice(1), this.last)) return false;
      const compiled = compiledBody(input.text, raw.display!.text);
      if (!compiled) return false;
      this.body = { source: normalize(input.text), operations: compiled };
      this.last = raw.stack;
      return true;
    } else {
      this.pending.push(...keys);
      if (this.pending.length > 1024) return false;
      if (raw.display?.kind === 'entry' || raw.display?.kind === 'mainStack' && raw.display.modifiers) return !added;
      next = operations(this.pending);
      this.pending = [];
    }
    if (!next || !raw.stack || angle !== this.angle || this.steps.length + next.length > MAX_SEQUENCE_STEPS) return false;
    const before = this.prints;
    for (const step of next) {
      // Only the final top object can be checked against this frame's tape.
      if (this.prints > before && !('cmd' in step && step.cmd === 'PR1')) return false;
      if ('push' in step) this.depth++;
      else {
        const cmd = encodeCommand(step.cmd);
        if (this.depth < cmd.inputs || cmd.effect === 'printScreen' || cmd.effect === 'printStack' ||
            cmd.name === 'RAND' || cmd.name === 'RANM' || requiresCAS(cmd.name)) return false;
        this.depth += cmd.outputs - cmd.inputs;
        if (cmd.effect === 'print') this.prints++;
      }
      this.steps.push(step);
      // A discarded trial that returned to the untouched baseline contributes no result.
      if (this.depth === 0 && !this.prints) this.steps = [];
    }
    if ((added > 0) !== (this.prints > before) || raw.stack.length !== this.base.length + this.depth ||
        !isDeepStrictEqual(raw.stack.slice(this.depth), this.base)) return false;
    this.last = raw.stack;
    return true;
  }

  proposal(evidence: SandboxEvidence): SandboxApplication | undefined {
    if (this.blocked || this.pending.length || this.body || !this.angle || !this.depth ||
        !evidence.stack || evidence.stack.depth < this.depth) return;
    if (this.steps.some(step => 'cmd' in step && ['DROP', 'DROP2'].includes(step.cmd))) return;
    const expected = evidence.stack.levels.slice(0, this.depth);
    // Offer only new, decodable levels. Preserved sandbox objects and
    // numbers mentioned in an answer can never become foreground targets.
    if (expected.some(level => level.value === null)) return;
    return structuredClone({ steps: this.steps, expected, prints: this.prints, angle: this.angle });
  }
}
