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
import { localText, requestLanguage } from './language.js';
import { assistantTimeout } from './limits.js';
import type { MCPToolHandle } from './mcp-client.js';
import {
  flushConversationLog,
  openConversationLogOrWarn,
  type ConversationLog,
} from './conversation-log.js';
import type { AgentEvent } from './events.js';
import { Mac50gMCPClient } from './mcp-client.js';
import { ModelError, ModelListError, requireModel } from './providers/models.js';
import { createProvider, type ProviderName } from './providers/factory.js';
import type { SandboxConnection } from './sandbox/client.js';
import { SandboxSession } from './sandbox/session.js';

// The ai-elements-vue chat page supplies the request and provider.
// The server exposes calculator operations only and streams progress over SSE.
// Bind only to 127.0.0.1.

export interface WebServerOptions {
  port: number;
  socketPath: string;
  serverEntry: string;
  webDist: string;
  maxIterations: number;
  timeoutMs?: number;
  /** Configured by the local launcher. Request bodies cannot select a database or query program. */
  lookupHandbook?: AssistantParams['lookupHandbook'];
  sandbox?: SandboxConnection;
  sandboxLookup?: (signal: AbortSignal) => NonNullable<AssistantParams['sandboxLookup']>;
  /** Inject test doubles to avoid live models and devices. */
  createProvider?: typeof createProvider;
  createMCPClient?: () => MCPToolHandle & { connect?: (signal?: AbortSignal) => Promise<void> };
  sequenceTrial?: (intent: string) => SequenceTrial;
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

// Only a decoded request can carry a language preference. Keep invalid
// transport messages in English and validate actions in their own handlers.
async function readRequest<T extends { language?: string }>(req: IncomingMessage, res: ServerResponse) {
  try {
    const body = JSON.parse(await readBody(req)) as T | null;
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      const language = requestLanguage(body.language);
      return { body, language, text: localText(language).web };
    }
  } catch { /* Use the same response for malformed or non-object JSON. */ }
  writeJSON(res, 400, { code: 'invalidJSON', error: localText('en').web.invalidJSON });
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
  // Fall back to index.html so the single-page app can route unknown paths.
  if (!existsSync(filePath)) {
    filePath = join(root, 'index.html');
  }
  if (!existsSync(filePath)) {
    writeJSON(res, 404, { error: `Missing frontend build. Run pnpm build to create ${filePath}.` });
    return;
  }

  res.writeHead(200, {
    'content-type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream',
  });
  createReadStream(filePath).pipe(res);
}

export async function startWebServer(options: WebServerOptions): Promise<WebServerHandle> {
  // Only in-process tests can configure trials. Missing test doubles must never
  // route to live services or personal calculators.
  const { sequenceTrial, createMCPClient, createProvider: injectedProvider } = options;
  if (sequenceTrial && options.sandbox) throw Error('An isolated trial cannot use the app sandbox.');
  if (sequenceTrial !== undefined && (typeof sequenceTrial !== 'function' || typeof createMCPClient !== 'function'
    || typeof injectedProvider !== 'function' || injectedProvider === createProvider)) {
    throw Error('Inject both a simulated model and an isolated calculator for sequence trials.');
  }
  const providerFor: typeof createProvider = (name, config) => {
    const provider = (injectedProvider ?? createProvider)(name, config);
    if (sequenceTrial && !isTrialProvider(provider.name)) {
      throw Error('Sequence trials require a simulated model.');
    }
    return provider;
  };
  const gate = new RunGate();
  // Changing conversationId or reloading cannot let a spent trial revision print or generate again.
  const consumed = sequenceTrial ? new Set<string>() : undefined;
  // Run one local task at a time. Discard the previous session on a window switch or reload.
  let conversation: { id: string; traceId: string; turn: number; checkpoint: ReturnType<typeof createCheckpoint>;
    sandbox?: SandboxSession } | undefined;
  let pending: {
    id: string;
    sequence: boolean;
    finish: (approved: boolean, reason: 'user' | 'automatic') => void;
  } | undefined;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/health') {
      writeJSON(res, 200, { ok: true, ...(options.sandbox && { sandbox: true }) });
      return;
    }
    if (req.method === 'POST' && req.url === '/api/confirm') {
      try {
        const confirmation = JSON.parse(await readBody(req));
        const { id, approved, source } = confirmation;
        if (!pending || id !== pending.id || typeof approved !== 'boolean') {
          return writeJSON(res, 409, { ok: false });
        }
        // Auto-approve only the current local sequence. Clearing requires manual approval. The source
        // cannot change the proposal or future permissions.
        const fields = Object.keys(confirmation).length;
        if (fields === 2) pending.finish(approved, 'user');
        else if (fields === 3 && source === 'automatic' && approved && pending.sequence) pending.finish(true, 'automatic');
        else return writeJSON(res, 409, { ok: false });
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
      const request = await readRequest<{
        language?: string;
        intent?: string;
        provider?: string;
        apiKey?: string;
        model?: string;
        baseURL?: string;
        vision?: boolean;
        history?: unknown;
        conversationId?: string;
        sandboxOnly?: boolean;
        debugLink?: boolean;
        historySelection?: unknown;
      }>(req, res);
      if (!request) return;
      const { body, language, text } = request;

      if (body.sandboxOnly !== undefined && typeof body.sandboxOnly !== 'boolean' ||
          body.conversationId !== undefined && typeof body.conversationId !== 'string' ||
          ['sequenceTrial', 'sequenceReview', 'sequenceRollout', 'executor', 'approvalMode', 'autoApprove',
            'sandbox', 'sandboxLookup', 'sandboxSession', 'connection', 'socketPath', 'deviceAccess', 'target', 'copy']
        .some(key => Object.hasOwn(body, key))) {
        return writeJSON(res, 400, { code: 'invalidJSON', error: text.approval });
      }
      if (body.sandboxOnly && !options.sandbox) {
        return writeJSON(res, 400, { code: 'unavailable', error: localText(language).sandbox.unavailable });
      }
      if (typeof body.intent !== 'string' || !body.intent || !body.apiKey || !body.provider) {
        writeJSON(res, 400, { code: 'missingFields', error: text.missingRun });
        return;
      }
      if (body.provider !== 'deepseek' && body.provider !== 'openai' && body.provider !== 'claude') {
        writeJSON(res, 400, { code: 'unknownProvider', error: text.unknownProvider });
        return;
      }
      // Check model eligibility before session, device, or resume access. Ignore legacy reasoning flags.
      let model: string;
      try {
        model = requireModel(body.provider, body.model, body.vision === true || body.sandboxOnly === true);
      } catch (error) {
        if (!(error instanceof ModelError)) throw error;
        return writeJSON(res, 400, { code: error.code, error: error.localized(language) });
      }
      const run = gate.enter();
      if (!run) {
        writeJSON(res, 409, { code: 'busy', error: text.busy });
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
      const timeoutMs = assistantTimeout(options.timeoutMs, !!options.sandbox, body.sandboxOnly);
      let log: ConversationLog | undefined;
      let connection: MCPToolHandle | undefined;
      try {
        const proposal = sequenceTrial?.(body.intent);
        if (sequenceTrial && !proposal) throw Error('No sequence trial configured for this turn.');
        const provider = providerFor(body.provider as ProviderName, {
          apiKey: body.apiKey,
          model,
          baseURL: body.baseURL || undefined,
        });
        const mcp = body.sandboxOnly ? undefined : createMCPClient ? createMCPClient() : new Mac50gMCPClient({
          command: process.execPath,
          args: [options.serverEntry],
          env: { MAC50G_CONTROL_SOCKET: options.socketPath },
        });
        if (!mcp && !body.sandboxOnly) throw Error('The injected factory did not return a calculator client.');
        connection = mcp;
        const id = body.conversationId;
        if (!id || conversation?.id !== id) {
          await conversation?.sandbox?.close();
          const traceId = randomUUID();
          conversation = { id: id || randomUUID(), traceId, turn: 0, checkpoint: createCheckpoint(consumed),
            sandbox: options.sandbox && new SandboxSession(options.sandbox, traceId) };
        }
        log = await openConversationLogOrWarn({
          // Use immutable local session IDs for logging. Client-supplied
          // strings cannot establish trace identity.
          conversationId: conversation.traceId, turnId: ++conversation.turn,
          agentBuild: agentBuildID, executor: 'sequence',
          provider: provider.name,
          ...(provider.model ? { model: provider.model } : {}),
          intent: body.intent,
          options: {
            maxIterations: Number.isFinite(options.maxIterations) ? options.maxIterations : 'unlimited',
            timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 'unlimited',
            thinking: true,
            ...(body.sandboxOnly && { sandboxOnly: true }),
            vision: body.vision === true,
          },
        });
        if (log && body.debugLink === true) writeSSE(res, { type: 'run_started', runId: log.runId });
        const history = sessionHistory(log, body.history, body.historySelection);
        const confirm = (request: object, signal: AbortSignal) => new Promise<boolean>(resolve => {
          const id = randomUUID();
          const started = performance.now();
          function finish(approved: boolean, reason: 'user' | 'automatic' | 'aborted' | 'disconnected') {
            // Keep the approval source and outcome only. Traces cannot restore credentials or callbacks.
            if (log?.trace) log.write('confirmation_result', {
              status: approved ? 'approved' : reason === 'user' ? 'declined' : 'cancelled',
              reason, durationMs: Math.round(performance.now() - started),
            });
            signal.removeEventListener('abort', cancel);
            if (pending?.id === id) pending = undefined;
            resolve(approved);
          }
          const cancel = () => finish(false, signal.aborted ? 'aborted' : 'disconnected');
          pending = { id, sequence: 'kind' in request && request.kind === 'sequence', finish };
          signal.addEventListener('abort', cancel, { once: true });
          if (signal.aborted || !writeSSE(res, { type: 'confirmation', id, ...request })) cancel();
        });
        const result = await runAssistant({
          checkpoint: conversation.checkpoint,
          sandbox: conversation.sandbox, sandboxOnly: body.sandboxOnly,
          sandboxLookup: options.sandboxLookup?.(run.signal),
          sequenceTrial: proposal,
          sequenceReview: proposal ? undefined : {
            // Expose allowlisted local fields only. Keep device identities, grants, and restorable
            // execution handles off the page.
            confirm: ({ intent, operations, goals, prints, generations, preservedDepth, wake, completedSteps }, signal) =>
              confirm({ kind: 'sequence', intent, operations, goals, prints, generations, preservedDepth,
                ...(wake && { wake }), ...(completedSteps && { completedSteps }) }, signal),
          },
          lookupHandbook: options.lookupHandbook,
          confirmClear: confirm,
          language,
          provider,
          openCalculator: async (signal) => {
            if (!mcp) throw Error('No foreground connection in sandbox-only mode.');
            if (typeof mcp.connect === 'function') await mcp.connect(signal);
            return mcp;
          },
          intent: body.intent,
          history,
          signal: run.signal,
          options: {
            maxIterations: options.maxIterations,
            timeoutMs,
            vision: body.vision === true,
          },
          log,
          onEvent: (event: AgentEvent) => {
            if (!writeSSE(res, event)) {
              run.abort();
              throw new Error('The client disconnected');
            }
          },
        });
        writeSSE(res, { type: 'done', result });
      } catch (error) {
        if (!(error instanceof RunStopped) && !isAbortError(error) && !run.signal.aborted) {
          writeSSE(res, {
            type: 'error', code: error instanceof ModelError ? error.code : 'runFailed',
            message: error instanceof ModelError ? error.localized(language)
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
      const request = await readRequest<{ language?: string; provider?: string; apiKey?: string; baseURL?: string }>(req, res);
      if (!request) return;
      const { body, language, text } = request;
      if (!body.provider || !body.apiKey) {
        writeJSON(res, 400, { code: 'missingFields', error: text.missingModels });
        return;
      }
      if (body.provider !== 'deepseek' && body.provider !== 'openai' && body.provider !== 'claude') {
        writeJSON(res, 400, { code: 'unknownProvider', error: text.unknownProvider });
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
          return writeJSON(res, 400, { code: error.code, error: error.localized(language) });
        }
        writeJSON(res, 200, { models });
      } catch (error) {
        writeJSON(res, 500, {
          code: 'modelsFailed',
          error: error instanceof ModelListError ? text.modelList(error.status)
            : error instanceof Error ? error.message : String(error),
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
      gate.cancel();
      server.close(error => {
        if (error) return reject(error);
        // AppKit also retires the helper on EOF. A lost parent cannot acknowledge a final close.
        if (conversation?.sandbox) void conversation.sandbox.close().then(resolvePromise, () => resolvePromise());
        else resolvePromise();
      });
    }),
  };
}
