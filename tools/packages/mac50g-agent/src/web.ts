import { z } from 'zod';
import { TaskHistory } from './interaction/history.js';
import { budgetSchema } from './interaction/budget.js';
import { createCheckpoint } from './checkpoint.js';
import { ControlTask } from './control-task.js';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { bindTimeoutSignal, isAbortError, RunStopped } from './abort.js';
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
import { eligibility, modelRequest } from './model-request.js';
import { DiscoveryError } from './providers/discovery.js';
import { ModelError, ModelListError, requireModel } from './providers/models.js';
import { createProvider, getModelCapabilities, probeModel, type ProviderName } from './providers/factory.js';
import { SandboxFailure, type SandboxConnection } from './sandbox/client.js';
import { SandboxSession, type VerifiedSandbox } from './sandbox/session.js';
import type { SequenceReview } from './sequence/review.js';

const handoffRequest = z.strictObject({
  conversationId: z.string().min(1).max(256), ticket: z.uuid(), action: z.enum(['apply', 'document']),
  language: z.enum(['en', 'zh-Hans']), debugLink: z.boolean().optional(),
});

// Reject unknown transport fields structurally. Client data never supplies a
// calculator handle, execution policy, local trace identity or permission.
const runRequest = modelRequest.extend({
  intent: z.string().trim().min(1),
  provider: z.string().min(1),
  language: z.string().optional(),
  history: z.unknown().optional(),
  historySelection: z.unknown().optional(),
  conversationId: z.string().optional(),
  shareHistory: z.boolean().optional(),
  debugLink: z.boolean().optional(),
  budget: budgetSchema.optional(),
  thinking: z.boolean().optional(),
}).strict();
const fixtureRequest = runRequest.extend({ sandboxOnly: z.boolean().optional() });

interface Offer {
  ticket: string;
  expires: number;
  intent: string;
  provider: Pick<AssistantParams['provider'], 'name' | 'model'>;
  result: VerifiedSandbox;
}

// The ai-elements-vue chat page supplies the request and provider.
// The server exposes calculator operations only and streams progress over SSE.
// Bind only to 127.0.0.1.

export interface WebServerOptions {
  /** Supplied by the native launcher, never by a browser request. */
  windowToken?: string;
  documentID?: string;
  historyDirectory?: string;
  port: number;
  socketPath: string;
  serverEntry: string;
  webDist: string;
  maxIterations: number;
  timeoutMs?: number;
  /** Configured by the local launcher. Request bodies cannot select a database or query program. */
  lookupHandbook?: AssistantParams['lookupHandbook'];
  sandbox?: SandboxConnection;
  controlChannel?: SandboxConnection;
  sandboxLookup?: (signal: AbortSignal) => NonNullable<AssistantParams['sandboxLookup']>;
  /** Inject test doubles to avoid live models and devices. */
  createProvider?: typeof createProvider;
  createMCPClient?: () => MCPToolHandle & { connect?: (signal?: AbortSignal) => Promise<void> };
  sequenceTrial?: (intent: string) => SequenceTrial;
}

class RunGate {
  private current: AbortController | null = null;
  private retired = false;

  enter(): AbortController | undefined {
    if (this.current || this.retired) return undefined;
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

  retire() { this.retired = true; }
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

export function startWebServer(options: WebServerOptions): Promise<WebServerHandle> {
  return listen(options, !options.sequenceTrial);
}

// The baseline requires an explicit, in-process fixture. Injecting an offline
// provider into the regular server still exercises the current product loop.
export async function startSequenceFixture(options: WebServerOptions): Promise<WebServerHandle> {
  if (!options.createProvider || options.createProvider === createProvider || options.windowToken || options.controlChannel) {
    throw Error('A sequence comparison needs an isolated provider and cannot control a native window.');
  }
  return listen(options, false);
}

async function listen(options: WebServerOptions, interactive: boolean): Promise<WebServerHandle> {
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
  const document = options.documentID && options.windowToken
    ? new TaskHistory(options.documentID, options.historyDirectory) : undefined;
  await document?.load();
  // Changing conversationId or reloading cannot let a spent trial revision print or generate again.
  const consumed = sequenceTrial ? new Set<string>() : undefined;
  // Run one local task at a time. Discard the previous session on a window switch or reload.
  let conversation: { id: string; traceId: string; turn: number; checkpoint: ReturnType<typeof createCheckpoint>;
    sandbox?: SandboxSession; offer?: Offer; history: TaskHistory } | undefined;
  let pending: {
    id: string;
    sequence: boolean;
    finish: (approved: boolean, reason: 'user' | 'automatic') => void;
  } | undefined;
  const calculator = (task?: ControlTask) => createMCPClient ? createMCPClient() : new Mac50gMCPClient({
    command: process.execPath,
    args: [options.serverEntry],
    env: { MAC50G_CONTROL_SOCKET: options.socketPath, ...(task && { MAC50G_CONTROL_TASK_ID: task.id }) },
  });

  function stream(res: ServerResponse, run: AbortController, logger: () => ConversationLog | undefined,
      handoff = false) {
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
    const confirm = (request: object, signal: AbortSignal) => new Promise<boolean>(resolve => {
      const id = randomUUID();
      const started = performance.now();
      function finish(approved: boolean, reason: 'user' | 'automatic' | 'aborted' | 'disconnected') {
        // Attribute waiting time without storing the grant, token or action payload.
        const log = logger();
        if (log?.trace) log.write('confirmation_result', {
          status: approved ? 'approved' : reason === 'user' ? 'declined' : 'cancelled',
          kind: 'kind' in request ? request.kind : undefined,
          ...('highImpact' in request && { highImpact: request.highImpact }),
          ...('kind' in request && request.kind === 'budget' && 'reason' in request && { budgetReason: request.reason }),
          reason, durationMs: Math.round(performance.now() - started),
        });
        signal.removeEventListener('abort', cancel);
        if (pending?.id === id) pending = undefined;
        resolve(approved);
      }
      const cancel = () => finish(false, signal.aborted ? 'aborted' : 'disconnected');
      const ordinary = 'kind' in request && (request.kind === 'sequence' ||
        request.kind === 'task' && 'highImpact' in request && request.highImpact === false);
      pending = { id, sequence: !handoff && ordinary, finish };
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted || !writeSSE(res, { type: 'confirmation', id, ...request })) cancel();
    });
    // The browser receives no device identity, permission or restorable plan.
    const review: SequenceReview['confirm'] =
      ({ intent, operations, goals, prints, generations, preservedDepth, wake, completedSteps }, signal) =>
        confirm({ kind: 'sequence', ...(handoff && { handoff }), intent, operations, goals, prints, generations,
          preservedDepth, ...(wake && { wake }), ...(completedSteps && { completedSteps }) }, signal);
    const onEvent = (event: AgentEvent) => {
      if (!writeSSE(res, event)) {
        run.abort();
        throw new Error('The client disconnected');
      }
    };
    return { onClientGone, confirm, review, onEvent };
  }

  const server = createServer(async (req, res) => {
    // Keep the startup health check public. Reject other windows before
    // reading a body, opening a document or invoking any provider or device.
    if (req.url?.startsWith('/api/') && !(req.method === 'GET' && req.url === '/api/health') &&
        (options.windowToken !== undefined || options.documentID !== undefined)) {
      const host = '127.0.0.1:' + req.socket.localPort;
      res.setHeader('cache-control', 'no-store');
      if (!options.windowToken || req.headers.host !== host ||
          (req.headers.origin !== undefined && req.headers.origin !== 'http://' + host) ||
          req.headers['x-mac50g-client'] !== 'assistant' || req.headers['x-mac50g-window'] !== options.windowToken) {
        return writeJSON(res, 403, { error: 'Forbidden' });
      }
    }
    if (req.method === 'GET' && req.url === '/api/health') {
      writeJSON(res, 200, { ok: true, ...(options.sandbox && { sandbox: true }) });
      return;
    }
    if (req.method === 'GET' && req.url === '/api/conversation') {
      res.setHeader('cache-control', 'no-store');
      return writeJSON(res, 200, document?.view() ?? {});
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
    if (req.method === 'POST' && req.url === '/api/handoff') {
      if (interactive) return writeJSON(res, 404, { error: 'not found' });
      const request = await readRequest<{ language?: string }>(req, res);
      if (!request) return;
      const { language, text } = request;
      const input = handoffRequest.safeParse(request.body).data;
      if (!input) return writeJSON(res, 400, { code: 'invalidJSON', error: text.approval });
      const offer = conversation?.offer;
      const sandbox = conversation?.sandbox;
      const message = localText(language).handoff;
      if (!conversation || input.conversationId !== conversation.id || !sandbox || !offer ||
          offer.ticket !== input.ticket || performance.now() >= offer.expires || !sandbox.owns(offer.result.source) ||
          !(input.action === 'apply' ? offer.result.application : offer.result.document)) {
        return writeJSON(res, 409, { code: 'handoffExpired', error: message.expired });
      }
      const run = gate.enter();
      if (!run) return writeJSON(res, 409, { code: 'busy', error: text.busy });
      // Claim once before any await. A disconnect, refusal or lost receipt cannot replay a print or a save.
      conversation.offer = undefined;
      let log: ConversationLog | undefined;
      let connection: MCPToolHandle | undefined;
      const { onClientGone, review, onEvent } = stream(res, run, () => log, true);
      const startedAt = Date.now();
      const timeoutMs = input.action === 'document' ? 600_000 : assistantTimeout(options.timeoutMs, true, false);
      const bound = bindTimeoutSignal(run.signal, timeoutMs);
      const route = input.action === 'apply' ? 'sequence' : 'sandbox';
      let retire = false;
      try {
        log = await openConversationLogOrWarn({
          conversationId: conversation.traceId, turnId: ++conversation.turn, agentBuild: agentBuildID,
          executor: 'sequence', provider: 'local', intent: offer.intent, options: { handoff: input.action, timeoutMs },
        });
        if (log && input.debugLink) writeSSE(res, { type: 'run_started', runId: log.runId });
        log?.write('agent_decision', { stage: 'handoff', status: 'requested', action: input.action });
        let result;
        if (input.action === 'document') {
          const opened = await sandbox.handoff(offer.result.source, 'document', bound.signal);
          // A replacement calculator may use the same foreground socket path.
          // Permanently close this sidecar to new runs before releasing the active one.
          retire = opened;
          result = { answer: opened ? message.opened : message.unchanged, keys: [], toolCallCount: 0,
            verified: false, readBack: false, mismatch: false };
          log?.write('agent_decision', { stage: 'handoff', action: 'document', status: opened ? 'opened' : 'unchanged' });
        } else {
          const { applySandbox } = await import('./sandbox/apply.js');
          result = await applySandbox(offer.result, {
            intent: offer.intent, provider: offer.provider, language, sandbox, checkpoint: conversation.checkpoint,
            confirm: review, log, onEvent, options: { timeoutMs }, signal: bound.signal,
            openCalculator: async signal => {
              const client = calculator();
              connection = client;
              await client.connect?.(signal);
              return client;
            },
          });
        }
        log?.write('run_end', { status: 'ok', durationMs: Date.now() - startedAt, route, result });
        writeSSE(res, { type: 'done', result });
      } catch (error) {
        // Cancellation can race native activation. A missing acknowledgment cannot establish
        // which document owns the path, even if the browser has already gone away.
        if (input.action === 'document' && !(error instanceof SandboxFailure &&
            ['busy', 'wrongSession', 'accessDenied', 'screenChanged', 'requiresRestore'].includes(error.code))) {
          retire = true;
        }
        log?.write('run_end', { status: 'error', durationMs: Date.now() - startedAt, route, reason: 'handoffUnknown' });
        writeSSE(res, { type: 'error', code: 'handoffUnknown', message: message.uncertain });
      } finally {
        if (retire) gate.retire();
        bound.dispose();
        res.off('close', onClientGone);
        await flushConversationLog(log);
        await connection?.close().catch(() => {});
        if (!res.writableEnded) res.end();
        // EOF lets AppKit release the retired page after the terminal trace has reached disk.
        if (retire) await options.sandbox?.disconnect?.().catch(() => {});
        gate.leave(run);
      }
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
        budget?: unknown;
        shareHistory?: boolean;
      }>(req, res);
      if (!request) return;
      const { body, language, text } = request;

      if (typeof body.intent !== 'string' || !body.intent || typeof body.apiKey !== 'string' || !body.apiKey ||
          !body.provider || (body.baseURL != null && typeof body.baseURL !== 'string')) {
        writeJSON(res, 400, { code: 'missingFields', error: text.missingRun });
        return;
      }
      if (body.provider !== 'deepseek' && body.provider !== 'openai' && body.provider !== 'claude') {
        writeJSON(res, 400, { code: 'unknownProvider', error: text.unknownProvider });
        return;
      }
      // Check model eligibility before session, device, or resume access. Ignore legacy reasoning flags.
      const parsed = modelRequest.safeParse(body);
      if (!parsed.success) return writeJSON(res, 400, { code: 'invalidJSON', error: text.invalidJSON });
      const envelope = (interactive ? runRequest : fixtureRequest).safeParse(body);
      if (!envelope.success) return writeJSON(res, 400, { code: 'invalidJSON', error: text.approval });
      const allowance = envelope.data.budget;
      if (body.sandboxOnly && !options.sandbox) {
        return writeJSON(res, 400, { code: 'unavailable', error: localText(language).sandbox.unavailable });
      }
      const config = parsed.data;
      const prior = document ?? (body.conversationId === conversation?.id ? conversation?.history : undefined);
      if (interactive && (document && body.conversationId !== document.id ||
          prior?.changedService(body.provider, config.baseURL) && body.shareHistory === undefined)) {
        return writeJSON(res, 409, { code: 'historyChoice', error: text.approval });
      }
      try {
        config.model = requireModel(body.provider, config.model);
        if (!injectedProvider) {
          const code = eligibility(body.provider, config);
          if (code) return writeJSON(res, 400, { code, error: text[code] });
        }
      } catch (error) {
        if (!(error instanceof ModelError)) throw error;
        return writeJSON(res, 400, { code: error.code, error: error.localized(language) });
      }
      const run = gate.enter();
      if (!run) {
        writeJSON(res, 409, { code: 'busy', error: text.busy });
        return;
      }

      if (conversation) conversation.offer = undefined;
      let log: ConversationLog | undefined;
      const { onClientGone, confirm, review, onEvent } = stream(res, run, () => log);
      const timeoutMs = assistantTimeout(options.timeoutMs, !!options.sandbox, body.sandboxOnly);
      let connection: MCPToolHandle | undefined;
      const control = options.controlChannel && new ControlTask(options.controlChannel);
      try {
        await control?.begin(run.signal);
        const proposal = sequenceTrial?.(body.intent);
        if (sequenceTrial && !proposal) throw Error('No sequence trial configured for this turn.');
        const provider = providerFor(body.provider, config);
        const mcp = body.sandboxOnly ? undefined : calculator(control);
        if (!mcp && !body.sandboxOnly) throw Error('The injected factory did not return a calculator client.');
        connection = mcp;
        const id = body.conversationId;
        if (!id || conversation?.id !== id || interactive && body.shareHistory === false) {
          await conversation?.sandbox?.close();
          const traceId = randomUUID();
          conversation = { id: id || randomUUID(), traceId, turn: 0, checkpoint: createCheckpoint(consumed),
            history: prior ?? new TaskHistory(),
            sandbox: options.sandbox && new SandboxSession(options.sandbox, traceId) };
        }
        log = await openConversationLogOrWarn({
          // Use immutable local session IDs for logging. Client-supplied
          // strings cannot establish trace identity.
          conversationId: conversation.traceId, turnId: ++conversation.turn,
          agentBuild: agentBuildID, executor: interactive ? 'interaction' : 'sequence',
          provider: provider.name,
          ...(provider.model ? { model: provider.model } : {}),
          intent: body.intent,
          options: {
            maxIterations: allowance?.maxCalls ?? (Number.isFinite(options.maxIterations) ? options.maxIterations : 'unlimited'),
            timeoutMs: allowance?.timeoutMs ?? (Number.isFinite(timeoutMs) ? timeoutMs : 'unlimited'),
            maxTokens: allowance?.maxTokens, maxOutputTokens: config.maxOutputTokens,
            thinking: true,
            ...(body.sandboxOnly && { sandboxOnly: true }),
            vision: body.vision === true,
          },
        });
        if (log && body.debugLink === true) writeSSE(res, { type: 'run_started', runId: log.runId });
        const history = interactive ? undefined : sessionHistory(log, body.history, body.historySelection);
        const local = conversation.history;
        const interaction = interactive ? {
          history: local, share: body.shareHistory !== false, review: confirm, controlTaskID: control?.id,
          windowTokens: injectedProvider ? undefined : getModelCapabilities(body.provider, config).contextWindow,
          budget: { maxCalls: options.maxIterations, timeoutMs, ...allowance },
        } : undefined;
        let candidate: VerifiedSandbox | undefined;
        const result = await runAssistant({
          interaction,
          onSandboxSuccess(value) { candidate = value; },
          checkpoint: conversation.checkpoint,
          sandbox: conversation.sandbox, sandboxOnly: body.sandboxOnly,
          sandboxLookup: options.sandboxLookup?.(run.signal),
          sequenceTrial: proposal,
          sequenceReview: proposal || interactive ? undefined : { confirm: review },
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
          onEvent,
        }).catch(async error => {
          if (interactive) await local.commit(body.intent!, '', body.provider!, config.baseURL ?? '', body.shareHistory !== false);
          throw error;
        });
        if (interactive) {
          await local.commit(body.intent, result.answer, body.provider, config.baseURL ?? '', body.shareHistory !== false);
        }
        // The opaque handle is added only to this live response, after the agent log has closed.
        if (id && !run.signal.aborted && result.sandbox && result.answerDelivered && candidate &&
            conversation.sandbox?.owns(candidate.source)) {
          const ticket = randomUUID();
          conversation.offer = { ticket, result: candidate, intent: body.intent, expires: performance.now() + 600_000,
            provider: { name: provider.name, model: provider.model } };
          const handoff = { ticket, apply: !!candidate.application, document: candidate.document };
          if (!writeSSE(res, { type: 'done', result: { ...result, handoff } })) conversation.offer = undefined;
        } else writeSSE(res, { type: 'done', result });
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
        try {
          await connection?.close();
        } finally {
          // Do not admit another task if a native release cannot be confirmed.
          await control?.end().catch(() => gate.retire());
          if (!res.writableEnded) res.end();
          gate.leave(run);
        }
      }
      return;
    }

    if (req.method === 'POST' && (req.url === '/api/models' || req.url === '/api/models/probe')) {
      const request = await readRequest<{ language?: string; provider?: string; apiKey?: string; baseURL?: string }>(req, res);
      if (!request) return;
      const { body, text } = request;
      if (!body.provider || typeof body.apiKey !== 'string' || !body.apiKey ||
          (body.baseURL != null && typeof body.baseURL !== 'string')) {
        writeJSON(res, 400, { code: 'missingFields', error: text.missingModels });
        return;
      }
      if (body.provider !== 'deepseek' && body.provider !== 'openai' && body.provider !== 'claude') {
        writeJSON(res, 400, { code: 'unknownProvider', error: text.unknownProvider });
        return;
      }
      const parsed = modelRequest.safeParse(body);
      if (!parsed.success) return writeJSON(res, 400, { code: 'invalidJSON', error: text.invalidJSON });
      const probe = req.url === '/api/models/probe';
      // Discovery is free of inference. Only an explicit local action can initiate a paid probe.
      if (probe && (injectedProvider || req.headers['x-mac50g-client'] !== 'assistant' ||
          !('approved' in body) || body.approved !== true || !parsed.data.model)) {
        return writeJSON(res, 400, { code: 'modelUnverified', error: text.modelUnverified });
      }
      const loading = new AbortController();
      const cancel = () => loading.abort();
      res.on('close', cancel);
      try {
        if (res.destroyed) return;
        if (probe) {
          const capabilities = await probeModel(body.provider, parsed.data, true, loading.signal);
          return writeJSON(res, 200, { capabilities });
        }
        const provider = providerFor(body.provider, parsed.data);
        const catalog = provider.discoverModels ? await provider.discoverModels(loading.signal)
          : { models: await provider.listModels() };
        writeJSON(res, 200, catalog);
      } catch (error) {
        if (loading.signal.aborted) return;
        if (probe) return writeJSON(res, 400, { code: 'modelUnverified', error: text.modelUnverified });
        if (error instanceof ModelListError) {
          return writeJSON(res, 500, { code: 'modelsFailed', status: error.status, error: text.modelList(error.status) });
        }
        // Never return a raw SDK error, which may contain URLs or provider output.
        const code = error instanceof DiscoveryError ? error.code : 'modelsNetwork';
        writeJSON(res, code === 'modelsTimeout' ? 504 : 502, { code, error: text[code] });
      } finally {
        res.off('close', cancel);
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
