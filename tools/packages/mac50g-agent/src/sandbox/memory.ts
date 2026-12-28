import { handbookFormat, type HandbookContext } from '../handbook-content.js';
import type { SandboxAttempt } from './session.js';
import type { SandboxEvidence } from './receipt.js';

// Keep the original citations and observed faults when the sliding provider window drops a tool call.
// A source excerpt or recovery history cannot become a device receipt.
export class SandboxMemory {
  private sources = new Map<string, unknown>();
  private faults: { attempt: number; operation?: string; evaluation?: SandboxEvidence['evaluation'];
    before?: string; error: string }[] = [];
  private recovery?: { fromAttempt: number; receipt: string; checkpoint?: string };
  private notes: { exchange: number; observation: object }[] = [];
  private exchanges = 0;

  manual(context: HandbookContext) {
    for (const block of context.summary.blocks) {
      const text = context.parts.find(p => p.type === 'text' && p.text.startsWith('[' + handbookFormat + ' ' + block.id + ' '));
      const excerpt = text?.type === 'text' ? text.text.split('\n').slice(1).join(' ').trim().slice(0, 144) : undefined;
      this.sources.set(block.id, { ...block, excerpt });
    }
  }

  observe(action: string, operation: string | undefined, text: string | undefined, prior: SandboxEvidence | undefined,
      frame: Awaited<ReturnType<SandboxAttempt['perform']>>) {
    if (action === 'restore' || action === 'restart') {
      // Drop abandoned tool exchanges, including their replay fields, paper and receipt identifiers.
      this.exchanges = 0;
      this.notes = [];
      // A new receipt can attest to the recovery boundary and prior diagnostic, never
      // to an abandoned stack or tape. A second recovery revokes the first reference.
      this.recovery = frame.receipt && frame.outcome === 'completed'
        ? { fromAttempt: frame.attempt - 1, receipt: frame.receipt, checkpoint: frame.checkpoint } : undefined;
    }
    if (frame.receipt && frame.outcome === 'romError' && frame.display?.kind === 'error' && frame.display.text) {
      this.faults.push({ attempt: frame.attempt, operation, evaluation: frame.evaluation,
        before: prior?.display?.text.slice(-320),
        error: frame.display.text.slice(0, 320) });
    }
    // Keep submitted text distinct from the compiled operand captured at EVAL.
    const observation = { action, operation, text, evaluation: frame.evaluation, receipt: frame.receipt, checkpoint: frame.checkpoint,
      outcome: frame.outcome, confirmed: frame.confirmed,
      screen: frame.display?.text.slice(-220), addedBytes: frame.printer?.addedBytes };
    this.notes.push({ exchange: this.exchanges, observation });
    if (frame.receipt && frame.receipt === this.recovery?.receipt) {
      return { ...this.recovery, diagnostics: this.faults.filter(f => f.attempt === this.recovery?.fromAttempt).slice(-8) };
    }
  }

  record() { this.exchanges++; }

  context() {
    const pairs = Math.min(6, this.exchanges);
    return {
      pairs,
      summary: {
        manualSourcesAlreadyRead: Array.from(this.sources.values()),
        diagnosticHistoryOnly: this.faults.slice(-8).map(fault => ({ ...fault,
          recoveryReceipt: fault.attempt === this.recovery?.fromAttempt ? this.recovery.receipt : undefined,
        })),
        earlierActiveObservations: this.notes.filter(n => n.exchange < this.exchanges - pairs)
          .slice(-12).map(n => n.observation),
      },
    };
  }
}
