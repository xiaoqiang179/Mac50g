import type { Checkpoint } from './checkpoint.js';
import type { ConversationLog } from './conversation-log.js';
import type { AgentEvent } from './events.js';
import type { Language } from './language.js';
import type { LLMProvider } from './providers/provider.js';
import type { TaskReview, TaskStatus } from './task-verification.js';

export interface AgentOptions {
  /** 隔离评测可保留模型调用，同时禁用所有设备访问。 */
  deviceAccess?: 'enabled' | 'disabled';
  maxIterations?: number;
  timeoutMs?: number;
  /** 声明与回执不一致时允许更正的次数，默认一次。 */
  verificationRetries?: number;
  vision?: boolean;
}

export interface AgentResult extends Partial<TaskReview> {
  /** 已到达设备边界，但本轮没有连接或执行。 */
  deviceBlocked?: true;
  answer: string;
  keys: string[];
  displayText?: string;
  stack?: { objectType?: string; text?: string };
  status?: TaskStatus;
  /** 设备效果及声明通过核对。原题是否答全由模型另在 completion 中报告。 */
  verified: boolean;
  /** 读回了非空的屏幕或栈。与 verified 分开：有读回不等于答复一致。 */
  readBack: boolean;
  /** 仅当有完整读回且声明与证据冲突时标记。 */
  mismatch: boolean;
  toolCallCount: number;
}

// 评测与应用共用同一判断，JS 调用方传入未知值时不能悄悄放行。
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
