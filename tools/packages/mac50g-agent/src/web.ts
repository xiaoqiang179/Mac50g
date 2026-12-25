import { createCheckpoint } from './checkpoint.js';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { isAbortError, RunStopped } from './abort.js';
import { agentBuildID, sessionHistory } from './session-trace.js';
import { runAssistant, type AssistantParams } from './assistant.js';
import { isTrialProvider, type SequenceTrial } from './sequence/dialogue.js';
import { DEFAULT_TIMEOUT_MS } from './limits.js';
import type { MCPToolHandle } from './mcp-client.js';
import {
  flushConversationLog,
  openConversationLogOrWarn,
  type ConversationLog,
} from './conversation-log.js';
import type { AgentEvent } from './events.js';
import { Mac50gMCPClient } from './mcp-client.js';
import { ModelError, requireModel } from './providers/models.js';
import { createProvider, type ProviderName } from './providers/factory.js';

// 本地网页前端：浏览器打开后进入由 ai-elements-vue 构建的对话界面，输入意图
// 与供应商，后端仅开放计算器操作，并把进度以 SSE 逐事件返回。
// 仅监听 127.0.0.1。

export interface WebServerOptions {
  port: number;
  socketPath: string;
  serverEntry: string;
  webDist: string;
  settleMs: number;
  maxIterations: number;
  timeoutMs?: number;
  /** 由本机启动入口配置，不能从请求体选择数据库或检索程序。 */
  lookupHandbook?: AssistantParams['lookupHandbook'];
  /** 测试注入，避免真实模型和计算器。 */
  createProvider?: typeof createProvider;
  createMCPClient?: () => MCPToolHandle & { connect?: (signal?: AbortSignal) => Promise<void> };
  sequenceTrial?: (intent: string) => SequenceTrial;
  /** 普通会话默认审阅序列，只有宿主可以为新会话指定旧入口。 */
  sequenceRollout?: () => boolean;
}

class RunGate {
  private current: AbortController | null = null;

  enter(): AbortController | undefined {
    if (this.current) return undefined;
    const controller = new AbortController();
    this.current = controller;
    return controller;
  }

  cancel(): boolean {
    if (!this.current) return false;
    this.current.abort();
    return true;
  }

  leave(controller: AbortController): void {
    if (this.current === controller) this.current = null;
  }
}

export interface WebServerHandle {
  port: number;
  url: string;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf-8');
}

function writeJSON(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function writeSSE(res: ServerResponse, event: unknown): boolean {
  if (res.destroyed || res.writableEnded) {
    return false;
  }
  res.write(`data: ${JSON.stringify(event)}\n\n`);
  return true;
}

function serveStatic(res: ServerResponse, webDist: string, pathname: string): void {
  const root = resolve(webDist);
  const target = normalize(join(root, pathname === '/' ? 'index.html' : pathname));
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    writeJSON(res, 403, { error: 'forbidden' });
    return;
  }

  let filePath = target;
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, 'index.html');
  }
  // 单页应用回退：未知路径返回 index.html，由前端路由/视图处理。
  if (!existsSync(filePath)) {
    filePath = join(root, 'index.html');
  }
  if (!existsSync(filePath)) {
    writeJSON(res, 404, { error: `未找到前端构建产物，请先运行 pnpm build（缺少 ${filePath}）` });
    return;
  }

  res.writeHead(200, {
    'content-type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream',
  });
  createReadStream(filePath).pipe(res);
}

export async function startWebServer(options: WebServerOptions): Promise<WebServerHandle> {
  // 试验入口仅由进程内的测试装配，禁止把缺失的替身回退到真实服务或个人计算器。
  const { sequenceTrial, createMCPClient, createProvider: injectedProvider } = options;
  if (options.sequenceRollout !== undefined && (sequenceTrial !== undefined ||
      typeof options.sequenceRollout !== 'function')) throw Error('不能混用发布策略与隔离脚本');
  if (sequenceTrial !== undefined && (typeof sequenceTrial !== 'function' || typeof createMCPClient !== 'function'
    || typeof injectedProvider !== 'function' || injectedProvider === createProvider)) {
    throw Error('序列试验需要同时注入模拟模型和隔离计算器');
  }
  const providerFor: typeof createProvider = (name, config) => {
    const provider = (injectedProvider ?? createProvider)(name, config);
    if (sequenceTrial && !isTrialProvider(provider.name)) {
      throw Error('序列试验只允许模拟模型');
    }
    return provider;
  };
  const gate = new RunGate();
  // 换 conversationId 或重载页面不能让已执行的试验版本再次打印或生成。
  const consumed = sequenceTrial ? new Set<string>() : undefined;
  // 本地网页一次只执行一个任务。切换窗口或重新载入后丢弃此前会话。
  let conversation: { id: string; traceId: string; turn: number; reviewed: boolean; checkpoint: ReturnType<typeof createCheckpoint> } | undefined;
  let pending: { id: string; finish: (approved: boolean) => void } | undefined;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/health') {
      writeJSON(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && req.url === '/api/confirm') {
      try {
        const confirmation = JSON.parse(await readBody(req));
        const { id, approved } = confirmation;
        if (Object.keys(confirmation).length !== 2 || !pending || id !== pending.id || typeof approved !== 'boolean') {
          return writeJSON(res, 409, { ok: false });
        }
        pending.finish(approved);
        return writeJSON(res, 200, { ok: true });
      } catch {
        return writeJSON(res, 400, { ok: false });
      }
    }
    if (req.method === 'POST' && req.url === '/api/cancel') {
      writeJSON(res, 200, { ok: gate.cancel() });
      return;
    }
    if (req.method === 'POST' && req.url === '/api/run') {
      let body: {
        language?: string;
        intent?: string;
        provider?: string;
        apiKey?: string;
        model?: string;
        baseURL?: string;
        vision?: boolean;
        history?: unknown;
        conversationId?: string;
        debugLink?: boolean;
        historySelection?: unknown;
      };
      try {
        body = JSON.parse(await readBody(req)) as typeof body;
      } catch {
        writeJSON(res, 400, { code: 'invalidJSON', error: '请求体不是合法 JSON' });
        return;
      }

      if (!body || ['sequenceTrial', 'sequenceReview', 'sequenceRollout'].some(key => Object.hasOwn(body, key))) {
        return writeJSON(res, 400, { code: 'invalidJSON', error: '请求体不能选择序列试验' });
      }
      if (typeof body.intent !== 'string' || !body.intent || !body.apiKey || !body.provider) {
        writeJSON(res, 400, { code: 'missingFields', error: body.language === 'en' ? 'Missing intent, API key or provider.' : '缺少 intent / apiKey / provider' });
        return;
      }
      if (body.provider !== 'deepseek' && body.provider !== 'openai' && body.provider !== 'claude') {
        writeJSON(res, 400, { code: 'unknownProvider', error: body.language === 'en' ? 'Unknown provider.' : `未知 provider：${body.provider}` });
        return;
      }
      // 必须先准入再接触会话、设备和恢复路径，旧客户端的思考字段一律忽略。
      let model: string;
      try {
        model = requireModel(body.provider, body.model, body.vision === true);
      } catch (error) {
        if (!(error instanceof ModelError)) throw error;
        return writeJSON(res, 400, { code: error.code, error: error.localized(body.language) });
      }
      const run = gate.enter();
      if (!run) {
        writeJSON(res, 409, { code: 'busy', error: body.language === 'en' ? 'An AI task is already running.' : '已有 AI 任务在运行' });
        return;
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });

      const onClientGone = () => {
        if (!res.writableEnded) run.abort();
      };
      res.on('close', onClientGone);
      const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      let log: ConversationLog | undefined;
      let connection: MCPToolHandle | undefined;
      try {
        const proposal = sequenceTrial?.(body.intent);
        if (sequenceTrial && !proposal) throw Error('未配置本轮序列试验');
        const provider = providerFor(body.provider as ProviderName, {
          apiKey: body.apiKey,
          model,
          baseURL: body.baseURL || undefined,
        });
        const mcp = createMCPClient ? createMCPClient() : new Mac50gMCPClient({
          command: process.execPath,
          args: [options.serverEntry],
          env: { MAC50G_CONTROL_SOCKET: options.socketPath },
        });
        if (!mcp) throw Error('未配置计算器客户端');
        connection = mcp;
        const id = body.conversationId;
        if (!id || conversation?.id !== id) {
          // 隔离试验自带目标，不能再走审阅。普通会话只选一次入口，失败后不跨版本重试。
          const reviewed = sequenceTrial === undefined && (options.sequenceRollout ? options.sequenceRollout() : true);
          if (typeof reviewed !== 'boolean') throw Error('无效的会话发布策略');
          conversation = { id: id || randomUUID(), traceId: randomUUID(), turn: 0, reviewed, checkpoint: createCheckpoint(consumed) };
        }
        log = await openConversationLogOrWarn({
          // 会话使用本机生成的只读标识，客户端提交的任意串不作为日志身份。
          conversationId: conversation.traceId, turnId: ++conversation.turn,
          agentBuild: agentBuildID, executor: conversation.reviewed || proposal ? 'sequence' : 'legacy',
          provider: provider.name,
          ...(provider.model ? { model: provider.model } : {}),
          intent: body.intent,
          options: {
            settleMs: options.settleMs,
            maxIterations: Number.isFinite(options.maxIterations) ? options.maxIterations : 'unlimited',
            timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 'unlimited',
            thinking: true,
            vision: body.vision === true,
          },
        });
        if (log && body.debugLink === true) writeSSE(res, { type: 'run_started', runId: log.runId });
        const history = sessionHistory(log, body.history, body.historySelection);
        const confirm = (request: object, signal: AbortSignal) => new Promise<boolean>(resolve => {
          const id = randomUUID();
          const started = performance.now();
          function finish(approved: boolean, reason = 'user') {
            // 只保留来源与结果，审批凭据和回调都不能从日志恢复。
            if (log?.trace) log.write('confirmation_result', {
              status: approved ? 'approved' : reason === 'user' ? 'declined' : 'cancelled',
              reason, durationMs: Math.round(performance.now() - started),
            });
            signal.removeEventListener('abort', cancel);
            if (pending?.id === id) pending = undefined;
            resolve(approved);
          }
          const cancel = () => finish(false, signal.aborted ? 'aborted' : 'disconnected');
          pending = { id, finish };
          signal.addEventListener('abort', cancel, { once: true });
          if (signal.aborted || !writeSSE(res, { type: 'confirmation', id, ...request })) cancel();
        });
        const result = await runAssistant({
          checkpoint: conversation.checkpoint,
          sequenceTrial: proposal,
          sequenceReview: conversation.reviewed ? {
            // 白名单只展示本机投影结果，不向页面交付设备身份、许可或可反序列化的执行句柄。
            confirm: ({ intent, operations, goals, prints, wake }, signal) =>
              confirm({ kind: 'sequence', intent, operations, goals, prints, ...(wake && { wake }) }, signal),
          } : undefined,
          lookupHandbook: options.lookupHandbook,
          confirmClear: confirm,
          language: body.language === 'en' ? 'en' : 'zh-Hans',
          provider,
          openCalculator: async (signal) => {
            if (typeof mcp.connect === 'function') await mcp.connect(signal);
            return mcp;
          },
          intent: body.intent,
          history,
          signal: run.signal,
          options: {
            settleMs: options.settleMs,
            maxIterations: options.maxIterations,
            timeoutMs,
            vision: body.vision === true,
          },
          log,
          onEvent: (event: AgentEvent) => {
            if (!writeSSE(res, event)) {
              run.abort();
              throw new Error('客户端已断开');
            }
          },
        });
        writeSSE(res, { type: 'done', result });
      } catch (error) {
        if (!(error instanceof RunStopped) && !isAbortError(error) && !run.signal.aborted) {
          writeSSE(res, {
            type: 'error', code: error instanceof ModelError ? error.code : 'runFailed',
            message: error instanceof ModelError ? error.localized(body.language)
              : error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        res.off('close', onClientGone);
        await flushConversationLog(log);
        await connection?.close();
        if (!res.writableEnded) res.end();
        gate.leave(run);
      }
      return;
    }

    if (req.method === 'POST' && req.url === '/api/models') {
      let body: { language?: string; provider?: string; apiKey?: string; baseURL?: string };
      try {
        body = JSON.parse(await readBody(req)) as typeof body;
      } catch {
        writeJSON(res, 400, { code: 'invalidJSON', error: '请求体不是合法 JSON' });
        return;
      }
      if (!body.provider || !body.apiKey) {
        writeJSON(res, 400, { code: 'missingFields', error: body.language === 'en' ? 'Missing provider or API key.' : '缺少 provider / apiKey' });
        return;
      }
      if (body.provider !== 'deepseek' && body.provider !== 'openai' && body.provider !== 'claude') {
        writeJSON(res, 400, { code: 'unknownProvider', error: body.language === 'en' ? 'Unknown provider.' : `未知 provider：${body.provider}` });
        return;
      }
      try {
        const provider = (sequenceTrial ? providerFor : createProvider)(body.provider as ProviderName, {
          apiKey: body.apiKey,
          baseURL: body.baseURL || undefined,
        });
        const models = await provider.listModels();
        if (!models.length) {
          const error = new ModelError('unsupported_reasoning_model');
          return writeJSON(res, 400, { code: error.code, error: error.localized(body.language) });
        }
        writeJSON(res, 200, { models });
      } catch (error) {
        writeJSON(res, 500, {
          code: 'modelsFailed',
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    if (req.method === 'GET') {
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      serveStatic(res, options.webDist, pathname);
      return;
    }

    writeJSON(res, 404, { error: 'not found' });
  });

  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(options.port, '127.0.0.1', resolvePromise);
  });
  const address = server.address() as AddressInfo;
  const port = address.port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolvePromise, reject) => {
      server.close(error => error ? reject(error) : resolvePromise());
    }),
  };
}
