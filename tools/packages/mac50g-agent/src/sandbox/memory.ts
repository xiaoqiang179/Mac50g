import { handbookFormat, type HandbookContext } from '../handbook-content.js';
import type { SandboxAttempt } from './session.js';
import type { SandboxEvidence } from './receipt.js';

type Frame = Awaited<ReturnType<SandboxAttempt['perform']>>;
type Failure = { action: string; code: string; inputSent?: false | null };

function excerpt(text: string | undefined, limit: number) {
  return text && text.length > limit ? text.slice(0, limit) + '…' : text;
}

// Project only public observations. Never keep a native frame, raw objects, paper
// identifiers, provider replay fields or issued permissions in model history.
function observation(action: string, operation: string | undefined, text: string | undefined,
    prior: SandboxEvidence | undefined, frame: Frame) {
  const { evaluation, stack, printer, display, confirmed, submitted, requested, outcome, stop } = frame;
  const added = printer?.addedBytes;
  const printed = added && prior?.attempt === frame.attempt && prior.printer &&
    printer.text.startsWith(prior.printer.text) ? printer.text.slice(prior.printer.text.length) : undefined;
  return {
    action, operation, text, outcome, stop, requested, submitted, confirmed, evaluation,
    screen: excerpt(display?.text, 320), kind: display?.kind, modifiers: display?.modifiers,
    softKeys: display?.softKeys.map(({ state, label }) => ({ state, label })),
    depth: stack?.depth, levels: stack?.levels.slice(0, 8).map(({ level, type, value }) =>
      value && value.length > 160 ? { level, type, preview: excerpt(value, 160) } : { level, type, value }),
    algebraicValue: frame.algebraicValue, addedBytes: added, printed: excerpt(printed, 160),
  };
}

type Entry = {
  index: number; attempt: number; exchange: number;
  fact: ReturnType<typeof observation> | (Failure & { outcome: 'rejected' | 'unknown' });
};

// Retain milestones and recent operations even after many intermediate reads.
// Omitted details remain available through read_history by stable one-based index.
function highlights(entries: Entry[], limit: number) {
  const effects = entries.filter(({ fact }) => !('code' in fact) &&
    (fact.evaluation || fact.addedBytes || fact.algebraicValue || fact.outcome !== 'completed'));
  const selected = new Set<Entry>();
  // A long run may have many subsequent evaluations or prints. Keep the
  // earliest such effects too, even after the first prompt has scrolled away.
  for (const item of [
    entries.at(-1),
    entries.find(({ fact }) => !('code' in fact) && fact.confirmed.length),
    effects.find(({ fact }) => !('code' in fact) && fact.evaluation),
    effects.find(({ fact }) => !('code' in fact) && fact.addedBytes),
  ]) if (item) selected.add(item);
  for (const item of [...effects.slice(-Math.floor(limit / 2)), ...entries.slice().reverse()]) {
    if (selected.size >= limit) break;
    selected.add(item);
  }
  return entries.filter(item => selected.has(item)).map(({ index, attempt, fact }) => {
    if ('code' in fact) return { index, attempt, ...fact };
    const { action, operation, outcome, evaluation, confirmed, depth, levels, algebraicValue, addedBytes } = fact;
    return {
      index, attempt, action, operation, outcome, evaluation, depth, algebraicValue,
      text: excerpt(fact.text, 96), screen: excerpt(fact.screen, 100),
      top: levels?.[0], addedBytes, printed: excerpt(fact.printed, 96),
      ...(confirmed.length <= 8 ? { confirmed } : { confirmedCount: confirmed.length }),
    };
  });
}

export type SandboxContinuation = ReturnType<typeof highlights>;

export class SandboxMemory {
  private sources = new Map<string, unknown>();
  private faults: { attempt: number; operation?: string; evaluation?: SandboxEvidence['evaluation'];
    before?: string; error: string; outcome: string; stop?: string; confirmed: string[][] }[] = [];
  private recovery?: { fromAttempt: number; receipt: string; checkpoint?: string };
  private previous?: SandboxContinuation;
  private attempt = 0;
  // Each entry is a bounded projection and skips lookups, so asking for
  // history cannot recursively enlarge history.
  private notes: Entry[] = [];
  private exchanges = 0;

  usePrevious(previous?: SandboxContinuation) {
    this.previous = previous;
  }

  continuation(): SandboxContinuation {
    return highlights(this.active(), 6);
  }

  private active() {
    return this.notes.filter(n => n.attempt === this.attempt);
  }

  history(from = 1) {
    const page = this.notes.slice(from - 1, from + 5);
    const entries = page.map(({ index, attempt, fact }) => ({
      index, attempt, historical: attempt !== this.attempt, ...fact,
    }));
    const next = from + entries.length;
    return { total: this.notes.length, entries, ...(next <= this.notes.length && { next }) };
  }

  manual(context: HandbookContext) {
    for (const block of context.summary.blocks) {
      const text = context.parts.find(p => p.type === 'text' && p.text.startsWith('[' + handbookFormat + ' ' + block.id + ' '));
      const excerpt = text?.type === 'text' ? text.text.split('\n').slice(1).join(' ').trim().slice(0, 144) : undefined;
      this.sources.set(block.id, { ...block, excerpt });
    }
  }

  observe(action: string, operation: string | undefined, text: string | undefined, prior: SandboxEvidence | undefined,
      frame: Frame) {
    this.attempt = frame.attempt;
    if (action === 'restore' || action === 'restart') {
      // Keep historical facts, but drop abandoned tool pairs and their replay fields.
      this.exchanges = 0;
      this.previous = undefined;
      this.recovery = frame.receipt && frame.outcome === 'completed'
        ? { fromAttempt: frame.attempt - 1, receipt: frame.receipt, checkpoint: frame.checkpoint } : undefined;
    }
    // A stopped batch has no terminal LCD. Its confirmed prefix and stop
    // reason still explain why replaying that input may fail again.
    if (frame.outcome !== 'completed' && frame.outcome !== 'prompt') {
      this.faults.push({ attempt: frame.attempt, operation, evaluation: frame.evaluation,
        before: prior?.display?.text.slice(-320), outcome: frame.outcome, stop: frame.stop,
        confirmed: frame.confirmed, error: frame.display?.kind === 'error'
          ? frame.display.text.slice(0, 320) : frame.stop ?? frame.outcome });
    }
    this.notes.push({ index: this.notes.length + 1, attempt: frame.attempt, exchange: this.exchanges,
      fact: observation(action, operation, text, prior, frame) });
    if (frame.receipt && frame.receipt === this.recovery?.receipt) {
      return { ...this.recovery, diagnostics: this.faults.filter(f => f.attempt === this.recovery?.fromAttempt).slice(-8) };
    }
  }

  record(failure?: Failure) {
    if (failure) {
      const { action, code, inputSent } = failure;
      this.notes.push({ index: this.notes.length + 1, attempt: this.attempt, exchange: this.exchanges,
        fact: { action, code, inputSent, outcome: inputSent === null ? 'unknown' : 'rejected' } });
    }
    this.exchanges++;
  }

  context() {
    const pairs = Math.min(6, this.exchanges);
    return {
      pairs,
      summary: {
        manualSourcesAlreadyRead: Array.from(this.sources.values()),
        diagnosticHistoryOnly: this.faults.slice(-8).map(fault => ({ ...fault,
          recoveryReceipt: fault.attempt === this.recovery?.fromAttempt ? this.recovery.receipt : undefined,
        })),
        previousTurnHistoryOnly: this.previous,
        historyCount: this.notes.length,
        earlierActiveObservations: highlights(this.active().filter(n => n.exchange < this.exchanges - pairs), 12),
      },
    };
  }
}
