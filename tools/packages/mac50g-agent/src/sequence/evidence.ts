import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { sequenceEn } from '../locales/sequence-en.js';
import type { SequenceDiagnostic } from './diagnostic.js';
import { stackVerifier } from './checks.js';
import { paperDelta, verifyPaperStep } from './paper.js';
import type { ValueRef } from './permissions.js';
import type { PreparedSequence } from './preflight.js';
import { MAX_STACK_DEPTH, MAX_STACK_NIBBLES, type SequenceObservation } from './readback.js';
import { sequenceRecordSchema, type SequenceReply, type SequenceResult } from './result.js';
import { rejected } from './validation.js';

// Budget JSON and the single attachment separately. Stop on overflow
// without deleting levels or earlier steps.
export const MAX_RESULT_BYTES = 64 * 1024;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function remainingFits(plan: PreparedSequence, confirmed: number, used: number, latest: SequenceObservation) {
  // Bound the suffix using measured objects only. Count each DUP copy at its own level and the final stack
  // again at the top level.
  const known = new Map<ValueRef | number, { json: number; nibbles: number }>();
  const key = (ref: ValueRef) => 'level' in ref ? ref.level : ref;
  latest.stack!.levels.forEach((level, i) => {
    const id = confirmed ? key(plan.steps[confirmed - 1].expected[i]) : i + 1;
    known.set(id, { json: bytes(level) - String(i + 1).length, nibbles: latest.nibbleCounts[i] });
  });
  for (const { step, op, expected } of plan.steps.slice(confirmed)) {
    let json = bytes({ depth: expected.length, levels: [] }) + Math.max(0, expected.length - 1);
    let nibbles = 0;
    for (const [i, ref] of expected.entries()) {
      const size = known.get(key(ref));
      json += (size?.json ?? 0) + String(i + 1).length;
      nibbles += size?.nibbles ?? 5;
    }
    used += bytes({ step, op }) + json * (step === plan.steps.length ? 2 : 1);
    if (used > MAX_RESULT_BYTES || expected.length > MAX_STACK_DEPTH || nibbles > MAX_STACK_NIBBLES) return false;
  }
  return true;
}

interface SequenceEvidence {
  record(after: SequenceObservation): SequenceReply | undefined;
  stop(code: string, diagnostic: SequenceDiagnostic, inputSent: boolean | null, after?: SequenceObservation,
    uncertain?: boolean): SequenceReply;
}

export function startEvidence(plan: PreparedSequence, initial: SequenceObservation,
    confirmed?: (snapshot: SequenceObservation) => void): SequenceEvidence | SequenceReply {
  const total = plan.steps.length;
  const { stack, identities, screenIdentity, header } = plan.baseline;
  if (initial.issue || !initial.stack || !initial.frame?.main || !initial.paper ||
      initial.frame.display?.text.split('\n')[0] !== header || initial.nibbleCounts.length !== stack.depth ||
      initial.identities.length !== stack.depth || !isDeepStrictEqual(initial.stack, stack) ||
      identities && !isDeepStrictEqual(initial.identities, identities) ||
      screenIdentity && createHash('sha256').update(initial.frame.pixels).digest('hex') !== screenIdentity) {
    return rejected(total, null, 'invalid_baseline', 'baselineChanged');
  }
  // ROM 2.15 prints the ALPHA command line. Reject before printing because
  // permission covers only the initial display.
  const changedScreen = plan.steps.find(s => s.print?.kind === 'screen' && s.keys.includes('alpha'));
  if (changedScreen) {
    return rejected(total, changedScreen.step, 'screen_target_changed', 'screenChanged');
  }
  if (!remainingFits(plan, 0, 0, initial)) {
    return rejected(total, null, 'evidence_budget', 'evidenceLimit');
  }

  const verifyStack = stackVerifier(plan, initial);
  const input = { steps: plan.steps.map(s => s.op) };
  const steps: SequenceResult['steps'][number][] = [];
  let previous = initial;
  let finished = false;

  function finish(reply: SequenceReply) {
    finished = true;
    return sequenceRecordSchema.parse({ input, reply }).reply;
  }

  function fields(after?: SequenceObservation) {
    return {
      total, steps, stack: after?.stack ?? null, display: after?.frame?.display ?? null,
      printer: paperDelta(initial.paper, after?.paper ?? null),
    };
  }

  function current() {
    if (finished) throw Error('Cannot append steps to a stopped sequence');
    return plan.steps[steps.length];
  }

  function stop(code: string, diagnostic: SequenceDiagnostic, inputSent: boolean | null, after?: SequenceObservation,
      uncertain = false): SequenceReply {
    const { step, op } = current();
    const executed = steps.length;
    // Record attempts without reusing old frames when receipts are lost. Keep the last confirmed state only
    // on cancellation between steps.
    if (inputSent === false) after = previous;
    else steps.push({ step, op, stack: after?.stack ?? null });
    const result = { ...fields(after), executed };
    const error = { code, message: sequenceEn[diagnostic], step };
    const lcd = after?.frame?.lcd ?? null;
    return finish(inputSent === null || inputSent && uncertain
      ? { diagnostic, lcd, result: { ...result, status: 'unknown', error: { ...error, inputSent } } }
      : { diagnostic, lcd, result: { ...result, status: 'interrupted', error: { ...error, inputSent } } });
  }

  function record(after: SequenceObservation): SequenceReply | undefined {
    const { step, op, print } = current();
    const command = print?.kind === 'object' ? 'PR1' : print?.kind === 'stack' ? 'PRST' : print ? 'PRLCD' : undefined;
    // Check screen printing against the approved frame only. A command line that changed the image cannot
    // justify a different frame.
    const paper = verifyPaperStep(previous.paper, after.paper, command, previous.stack, previous.frame?.pixels);
    const mismatch = !after.issue && (after.frame?.display?.text.split('\n')[0] !== header
      ? 'headerChanged' : verifyStack(current(), after));
    if (after.issue || !after.stack || !after.frame?.display || !paper.verified || mismatch) {
      const code = after.issue ?? (mismatch ? 'stack_mismatch' : 'paper_mismatch');
      const popup = code === 'not_main_stack';
      const diagnostic = popup ? 'popup' :
        mismatch || paper.issue || 'incompleteReadback';
      return stop(code, diagnostic, true, after, !popup && !mismatch);
    }
    const entry = { step, op, stack: after.stack };
    const result = { ...fields(after), status: 'completed' as const, executed: step,
      steps: [...steps, entry], stack: after.stack, display: after.frame.display };
    if (bytes(result) > MAX_RESULT_BYTES) {
      return stop('evidence_budget', 'recordLimit', true, after);
    }
    steps.push(entry);
    previous = after;
    // Resume only from steps verified by complete readback. Keep the failed state in the tool result alone.
    confirmed?.(after);
    if (step === total) return finish({ result, lcd: after.frame.lcd });
    if (!remainingFits(plan, step, bytes(steps), after)) {
      return stop('evidence_budget', 'nextLimit', false);
    }
    return undefined;
  }
  return { record, stop };
}
