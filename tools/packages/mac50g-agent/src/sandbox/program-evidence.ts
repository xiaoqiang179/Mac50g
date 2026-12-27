import { isDeepStrictEqual } from 'node:util';
import type { ProgramGoal } from './input.js';
import type { NativeFrame } from './receipt.js';
import type { DeviceAction } from './session.js';

// Compare complete displayed bodies. Do not normalize strings, case or token order.
function canonical(body: string) {
  return body.trim().split(/("(?:[^"\\]|\\.)*")/gu).map((part, i) => i % 2 ? part :
    part.replace(/\s+/gu, ' ').replaceAll('−', '-').replaceAll('×', '*').replaceAll('÷', '/')).join('');
}

// An observation of a final number cannot establish how it was obtained.
// The private raw stack stays local. Only active receipt IDs reach the planner.
export class ProgramEvidence {
  private saves = new Set<string>();
  private fault?: { receipt: string; checkpoints: Set<string> };
  private recovered?: string;
  private success?: { receipt: string; stack: string[] };
  private observed = false;
  private matches = false;

  constructor(private readonly plan?: ProgramGoal) {}

  record(action: DeviceAction['action'], raw: NativeFrame, receipt: string, live: string[], checkpoint?: string) {
    if (action === 'restore' || action === 'restart') {
      // Only the restore of a checkpoint saved before a witnessed failure can
      // attest to it. A later branch has no access to the discarded result.
      this.recovered = action === 'restore' && checkpoint && this.fault?.checkpoints.has(checkpoint)
        ? receipt : undefined;
      this.fault = this.success = undefined;
      // The session checks alias liveness. Reusing a surviving checkpoint
      // after reproducing the fault again must still work.
      if (action === 'restart') {
        this.saves.clear();
        this.observed = false;
      }
    }
    // Only this task's saves can attest to its fault. Restores prune branches
    // and the ninth save evicts the oldest alias in the session.
    for (const id of this.saves) if (!live.includes(id)) this.saves.delete(id);
    if (action === 'save' && checkpoint) this.saves.add(checkpoint);
    const input = raw.evaluation;
    if (input) this.observed = true;
    const plan = this.plan;
    if (!plan) return;
    // The final frame must describe this EVAL, never a suffix of unrelated keys.
    if (input?.body && input.position === raw.confirmed.length && (!plan.emptyStack || input.depth === 0)) {
      const same = !!plan.original && canonical(input.body) === canonical(plan.original);
      if (plan.goal === 'repair' && same && raw.outcome === 'romError') {
        this.fault = { receipt, checkpoints: new Set(this.saves) };
        this.success = this.recovered = undefined;
      }
      const eligible = plan.goal === 'run' ? !plan.original || same :
        !same && (this.recovered || (!plan.restore && this.fault));
      if (eligible && raw.outcome === 'completed' && raw.stack && raw.display?.kind === 'mainStack') {
        this.success = { receipt, stack: raw.stack };
      }
    }
    // A separate printing program may temporarily cover the result. Require
    // all the same objects again, including their original order and types.
    this.matches = !!this.success && isDeepStrictEqual(raw.stack, this.success.stack);
  }

  get status(): {
    plan?: ProgramGoal; fault?: string; execution?: string; eligibleCheckpoints?: string[];
    missing?: 'undeclaredProgram' | 'preFaultCheckpoint' | 'originalFault' | 'restoreCheckpoint' | 'execution' | 'resultStack';
  } | undefined {
    if (!this.plan) return this.observed ? { missing: 'undeclaredProgram' } : undefined;
    const fault = this.recovered ?? this.fault?.receipt;
    const eligible = this.plan.restore && !this.recovered
      ? [...this.saves].filter(id => !this.fault || this.fault.checkpoints.has(id)) : undefined;
    const missing = eligible && !eligible.length ? 'preFaultCheckpoint' :
      this.plan.goal === 'repair' && !fault ? 'originalFault' :
      eligible ? 'restoreCheckpoint' :
      !this.success ? 'execution' : !this.matches ? 'resultStack' : undefined;
    return { plan: this.plan, fault, execution: this.success?.receipt, missing,
      ...(eligible && { eligibleCheckpoints: eligible }) };
  }
}
