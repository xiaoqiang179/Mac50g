import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// 单次对话的持久化 JSONL 记录。每次助手运行创建一个文件，逐条追加带时间戳的结构化
// 事件（路由、模型请求/响应、思考增量、工具调用与结果、读回证据、最终结果），供排查
// 模型为何失败。API Key 等凭据不得写入记录。

export interface ConversationLog {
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
  let pending = Promise.resolve();
  let writeError: unknown;
  const write = (type: string, data: Record<string, unknown> = {}): void => {
    let line: string;
    try {
      line = `${JSON.stringify({ at: new Date().toISOString(), type, ...data })}\n`;
    } catch (error) {
      line = `${JSON.stringify({
        at: new Date().toISOString(),
        type: 'log_serialize_error',
        originalType: type,
        error: errorRecord(error),
      })}\n`;
    }
    pending = pending
      .then(() => appendFile(file, line, { encoding: 'utf8', mode: 0o600 }))
      .catch((error: unknown) => {
        writeError ??= error;
      });
  };
  write('run_start', { version: 1, runId, startedAt, ...start });
  return {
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
    console.error(`mac50g-agent 无法创建对话记录：${message}`);
    return undefined;
  }
}

export async function flushConversationLog(log: ConversationLog | undefined): Promise<void> {
  if (!log) return;
  try {
    await log.flush();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`mac50g-agent 对话记录写入失败：${message}`);
  }
}
