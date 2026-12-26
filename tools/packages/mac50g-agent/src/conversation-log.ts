import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { TraceEncoder } from './trace-log.js';
import { join, resolve } from 'node:path';

// Write one JSONL file per run with timestamped routing, model requests and
// responses, usage, tool calls and results, readbacks, and final outcomes.
// Keep API keys and other credentials out of diagnostic traces.

export interface ConversationLog {
  /**
   * Only the local logger receives debug details by default. Evaluations and external observers
   * get summaries.
   */
  readonly trace?: boolean;
  readonly runId: string;
  readonly file: string;
  write(type: string, data?: Record<string, unknown>): void;
  flush(): Promise<void>;
}

export function defaultConversationLogDirectory(): string {
  const configured = process.env.MAC50G_AGENT_LOG_DIR?.trim();
  if (configured) return resolve(configured);
  return join(
    homedir(),
    'Library',
    'Application Support',
    'com.sunyongqiang.Mac50g',
    'ai-assistant',
    'conversations',
  );
}

export function errorRecord(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message, ...(error.stack ? { stack: error.stack } : {}) };
  }
  return { message: String(error) };
}

export async function openConversationLog(
  start: Record<string, unknown>,
  directory = defaultConversationLogDirectory(),
): Promise<ConversationLog> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const file = join(directory, `${startedAt.replace(/[:.]/g, '-')}-${runId.slice(0, 8)}.jsonl`);
  const encoder = new TraceEncoder(runId);
  let pending = Promise.resolve();
  let writeError: unknown;
  const write = (type: string, data: Record<string, unknown> = {}): void => {
    const line = encoder.encode(type, data);
    pending = pending
      .then(() => appendFile(file, line, { encoding: 'utf8', mode: 0o600 }))
      .catch((error: unknown) => {
        writeError ??= error;
      });
  };
  write('run_start', { ...start, version: 2, startedAt });
  return {
    trace: true,
    runId,
    file,
    write,
    flush: async () => {
      await pending;
      if (writeError) throw writeError;
    },
  };
}

export async function openConversationLogOrWarn(
  start: Record<string, unknown>,
  directory?: string,
): Promise<ConversationLog | undefined> {
  try {
    return await openConversationLog(start, directory);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`mac50g-agent could not create the conversation log. ${message}`);
    return undefined;
  }
}

export async function flushConversationLog(log: ConversationLog | undefined): Promise<void> {
  if (!log) return;
  try {
    await log.flush();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`mac50g-agent could not write to the conversation log. ${message}`);
  }
}
