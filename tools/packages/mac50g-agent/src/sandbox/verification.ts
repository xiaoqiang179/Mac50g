import type { TaskReview } from '../task-verification.js';
import { finishSandbox } from './input.js';
import type { SandboxAttempt } from './session.js';

// The ROM can establish a measurement. The model still has to judge whether it answers the question.
export function reviewSandbox(attempt: SandboxAttempt, input: unknown) {
  const claim = finishSandbox.safeParse(input).data;
  const latest = attempt.latest;
  if (!claim || attempt.halted || !attempt.current() || !latest?.receipt || !latest.display || !latest.image || !latest.printer ||
      claim.receipt !== latest.receipt || !attempt.accepts(claim.receipt) ||
      claim.restores !== attempt.restores || claim.restarts !== attempt.restarts ||
      claim.printed !== (attempt.addedBytes > 0)) return;
  const { values, checks } = claim;
  const levels = latest.stack?.levels;
  // An ALG scalar is a visible measurement. Never synthesize an RPN level or a transferable stack.
  if (latest.algebraicValue !== undefined) {
    if (values.length !== 1 || values[0] !== latest.algebraicValue) return;
  } else if (levels?.[0]?.value && !values.length || values.some((v, i) => levels?.[i]?.value !== v)) return;
  if (checks.some(c => c.status === 'met' && !c.evidence.length || c.evidence.some(ref => !attempt.accepts(ref)))) return;
  const completion: TaskReview['completion'] = checks.some(c => c.status === 'missing') ? 'partial'
    : checks.some(c => c.status === 'uncertain') ? 'uncertain' : 'complete';
  // A pending edit, failed operation or unrecognized screen cannot certify completion.
  if (completion === 'complete' && (attempt.program.status?.missing || !checks.some(c => c.evidence.includes(claim.receipt)) ||
      ['error', 'prompt', 'entry', 'unknown', 'off'].includes(latest.display.kind))) return;

  let valid = true;
  const render = (text: string) => {
    const result = text.replace(/\{\{f([1-9]\d*)\}\}/g, (_, index: string) => {
      const value = values[Number(index) - 1];
      if (value === undefined) valid = false;
      return value ?? '';
    });
    if (result.includes('{{') || result.includes('}}') || result.length > 16384) valid = false;
    return result;
  };
  const answer = render(claim.answer);
  const review = checks.map(c => ({ ...c, finding: render(c.finding) }));
  if (!valid) return;
  return {
    answer, checks: review, completion, values,
    status: completion === 'complete' ? attempt.inputs ? 'verified' as const : 'readback' as const : 'partial' as const,
  };
}
