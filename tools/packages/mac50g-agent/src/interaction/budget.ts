import { z } from 'zod';
import { RunStopped, throwIfAborted } from '../abort.js';
import { DEFAULT_MAX_ITERATIONS, DEFAULT_TIMEOUT_MS } from '../limits.js';
import type { ModelUsage } from '../providers/provider.js';

export const budgetSchema = z.strictObject({
  maxCalls: z.int().positive().optional(),
  maxTokens: z.int().positive().optional(),
  timeoutMs: z.int().positive().optional(),
});
export type BudgetOptions = z.infer<typeof budgetSchema>;
export type BudgetPrompt = {
  kind: 'budget'; reason: 'calls' | 'tokens' | 'time'; calls: number; tokens: number; elapsedMs: number;
  tokensUnknown?: boolean;
};
export type ProposedAction = { proposal: object; gestures: object[] };
type TaskReview = { kind: 'task'; intent: string; scope: string } & (
  | { highImpact: false; actions?: never }
  | { highImpact: true; actions?: ProposedAction[] }
);
export type Review = (prompt: BudgetPrompt | TaskReview, signal: AbortSignal) => Promise<boolean>;

// Keep safety ceilings independent of the user's renewable allowance. One budget
// follows the calculator, private exploration, model corrections and tool calls.
const ceiling = { maxCalls: 1024, maxTokens: 4_000_000, timeoutMs: 3_600_000 };

export class TaskBudget {
  private readonly start: number;
  private waiting = 0;
  private calls = 0;
  private tokens = 0;
  private tokensUnknown = false;
  private readonly increment: Required<BudgetOptions>;
  private readonly limit: Required<BudgetOptions>;

  constructor(options: BudgetOptions, private readonly confirm: Review,
      private readonly signal: AbortSignal, private readonly clock = () => performance.now()) {
    this.start = clock();
    this.increment = {
      maxCalls: Math.min(options.maxCalls ?? DEFAULT_MAX_ITERATIONS, ceiling.maxCalls),
      maxTokens: Math.min(options.maxTokens ?? 500_000, ceiling.maxTokens),
      timeoutMs: Math.min(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, ceiling.timeoutMs),
    };
    this.limit = { ...this.increment };
  }

  snapshot() {
    return { calls: this.calls, tokens: this.tokens, ...(this.tokensUnknown && { tokensUnknown: true }),
      elapsedMs: Math.max(0, Math.round(this.clock() - this.start - this.waiting)) };
  }

  remainingTime() {
    return Math.max(1, Math.ceil(ceiling.timeoutMs - this.snapshot().elapsedMs));
  }

  get remainingTokens() {
    return Math.max(0, this.limit.maxTokens - this.tokens);
  }

  get pauseDue() {
    return this.snapshot().elapsedMs >= this.limit.timeoutMs;
  }

  async ask(prompt: Parameters<Review>[0]) {
    throwIfAborted(this.signal);
    const before = this.clock();
    try {
      const accepted = await this.confirm(prompt, this.signal);
      throwIfAborted(this.signal);
      return accepted;
    } finally {
      this.waiting += this.clock() - before;
    }
  }

  // Call only at safe boundaries, with no held keys or active input lease.
  async check(nextModel = false) {
    throwIfAborted(this.signal);
    const measured = this.snapshot();
    const thresholds = [
      ['time', 'timeoutMs', measured.elapsedMs],
      ['tokens', 'maxTokens', measured.tokens],
      ['calls', 'maxCalls', nextModel ? measured.calls : 0],
    ] as const;
    for (const [reason, key, value] of thresholds) {
      if (value < this.limit[key]) continue;
      if (value >= ceiling[key]) throw new RunStopped('Task safety limit reached.', 'iterations');
      if (!await this.ask({ kind: 'budget', reason, ...measured })) throw new RunStopped('Budget extension declined.', 'cancelled');
      // A large receipt can cross multiple increments. Never ask twice for the same overrun.
      this.limit[key] = Math.min(ceiling[key], value + this.increment[key]);
    }
    if (nextModel) this.calls++;
  }

  charge(usage: ModelUsage | undefined, fallback: number) {
    // A gateway can omit either counter. Reserve conservatively rather than
    // interpreting an unreported completion as free.
    const input = usage?.inputTokens, output = usage?.outputTokens;
    if (input == null || output == null) this.tokensUnknown = true;
    this.tokens += input == null || output == null ? Math.max(fallback, (input ?? 0) + (output ?? 0)) : input + output;
  }
}
