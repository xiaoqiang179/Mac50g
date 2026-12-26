import type { Checkpoint } from './checkpoint.js';
import type { ConversationLog } from './conversation-log.js';
import type { AgentEvent } from './events.js';
import type { Language } from './language.js';
import type { LLMProvider } from './providers/provider.js';
import type { TaskReview, TaskStatus } from './task-verification.js';

export interface AgentOptions {
  /** Isolated evaluations can call the model with device access disabled. */
  deviceAccess?: 'enabled' | 'disabled';
  maxIterations?: number;
  timeoutMs?: number;
  /** Corrections allowed when the declaration conflicts with a receipt. Defaults to one. */
  verificationRetries?: number;
  vision?: boolean;
}

export interface AgentResult extends Partial<TaskReview> {
  /** Private observations can never supply foreground keys, stack ownership or permission. */
  sandbox?: import('./sandbox/receipt.js').SandboxEvidence;
  /** The run reached the device boundary without connecting or executing anything. */
  deviceBlocked?: true;
  answer: string;
  keys: string[];
  displayText?: string;
  stack?: { objectType?: string; text?: string };
  status?: TaskStatus;
  /**
   * Device effects match the declaration. The model reports coverage of the request separately in
   * completion.
   */
  verified: boolean;
  /** A nonempty screen or stack was read. This alone cannot establish that the answer matches. */
  readBack: boolean;
  /** Set only when complete readback contradicts the declaration. */
  mismatch: boolean;
  toolCallCount: number;
}

// Apply the same check in the app and evaluations. Unknown values from JS callers must fail closed.
export function deviceDisabled(options?: AgentOptions): boolean {
  return options?.deviceAccess !== undefined && options.deviceAccess !== 'enabled';
}

export interface AgentParams {
  language?: Language;
  provider: LLMProvider;
  intent: string;
  options?: AgentOptions;
  onEvent?: (event: AgentEvent) => void;
  log?: ConversationLog;
  signal?: AbortSignal;
  history?: unknown;
  checkpoint?: Checkpoint;
}
