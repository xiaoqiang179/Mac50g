import type { SequenceDiagnostic } from './diagnostic.js';
import { isDeepStrictEqual } from 'node:util';
import { parseLiteral } from './input.js';
import type { ValueRef } from './permissions.js';
import type { PreparedSequence } from './preflight.js';
import type { SequenceObservation } from './readback.js';
import type { SequenceStack } from './result.js';

type Step = PreparedSequence['steps'][number];
type Level = SequenceStack['levels'][number];

// Normalize decimal spelling only. Preserve all digits and the integer/real
// distinction. A float tolerance could hide bad input.
function decimal(value: string, component = false) {
  const [mantissa, exponent] = value.replaceAll('−', '-').split(/[Ee]/);
  const [whole, fraction = ''] = mantissa.replace(/^[+-]/, '').split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  const significant = digits.replace(/0+$/, '');
  const kind = component || /[.Ee]/.test(value) ? 'real' : 'integer';
  const power = Number(exponent ?? 0) - fraction.length + digits.length - significant.length;
  return [kind, digits && mantissa.startsWith('-'), significant, digits ? power : 0];
}

function scalar(value: string) {
  return value.startsWith('(') ? value.slice(1, -1).split(',').map(v => decimal(v.trim(), true)) : decimal(value);
}

function normalize(value: string) {
  const parsed = parseLiteral(value);
  if (!parsed) return;
  if ('rows' in parsed) return parsed.rows.map(row => row.map(scalar));
  if ('tokens' in parsed) return parsed.tokens.map(t => t.replaceAll('−', '-').replaceAll('×', '*').replaceAll('÷', '/'));
  return scalar(value);
}

function matches({ kind, shape }: Step['checks'][number], { type, value }: Level) {
  if (kind === 'unknown') return true;
  // Exact division and roots can yield algebraic objects. Preserve fractions the calculator kept exact.
  if (kind === 'scalar') return ['integer', 'real', 'complex', 'algebraic'].includes(type);
  if (kind !== type || value === null) return false;
  if (!shape) return true;
  const literal = parseLiteral(value);
  return literal && 'rows' in literal && literal.kind === type && (type === 'matrix'
    ? literal.rows.length === shape[0] && literal.rows[0].length === shape[1]
    : literal.rows[0].length === shape[0]);
}

export function stackVerifier(plan: PreparedSequence, initial: SequenceObservation) {
  const inputs = new Map<number, string>();
  for (const step of plan.steps) for (const action of step.actions) {
    if (action.type === 'push') inputs.set(action.index + 1, action.object.text);
  }
  // DUP, swaps, and preserved slots share references. Bind identity at the first
  // readback and require exact matches thereafter.
  const identities = new Map<ValueRef, string>();
  return (step: Step, after: SequenceObservation): SequenceDiagnostic | undefined => {
    if (!after.stack || step.expected.length !== after.stack.depth ||
        after.identities.length !== after.stack.depth) return 'stackDepth';
    for (const [i, ref] of step.expected.entries()) {
      const level = after.stack.levels[i];
      const id = after.identities[i];
      const old = 'level' in ref ? initial.identities[ref.level - 1] : identities.get(ref);
      if (!id || (old !== undefined && id !== old)) return 'stackIdentity';
      if (!matches(step.checks[i], level)) return 'stackType';
      if ('input' in ref && !old) {
        const source = inputs.get(ref.input);
        if (!source || !level.value || !isDeepStrictEqual(normalize(source), normalize(level.value))) {
          return 'stackValue';
        }
      }
      identities.set(ref, id);
    }
  };
}
