import { randomUUID } from 'node:crypto';
import { runInteraction, type Interaction } from './interaction/run.js';
import { checkProvider } from './providers/models.js';
import { openSequenceTurn } from './resume.js';
import { localAnswer, recap } from './recap.js';
import type { ConfirmClear } from './clear-stack.js';
import { localText, type Language } from './language.js';
import { abortable, bindTimeoutSignal, isAbortError, isTimeoutReason, RunStopped, throwIfAborted } from './abort.js';
import { isTrialProvider } from './sequence/dialogue.js';
import { deviceDisabled, type AgentParams, type AgentResult } from './agent.js';
import { CalculatorSession } from './calculator-session.js';
import { assistantTimeout, lockTtlMs } from './limits.js';
import { readBack } from './verify.js';
import { errorRecord } from './conversation-log.js';
import type { MCPToolHandle } from './mcp-client.js';
import type { HandbookContext } from './handbook-content.js';
import { createHandbookLookup } from './handbook.js';
import type { SandboxSession, VerifiedSandbox } from './sandbox/session.js';

export interface AssistantParams extends AgentParams {
  interaction?: Interaction;
  // Only the host can inject an isolated trial. Request JSON, history,
  // and tool arguments cannot restore one.
  sequenceTrial?: import('./sequence/dialogue.js').SequenceTrial;
  // The provider may propose operations. Only an in-process callback can approve them, never client JSON.
  sequenceReview?: import('./sequence/review.js').SequenceReview;
  // Only the host can provide this connection. The page may narrow available tools to this target.
  sandbox?: SandboxSession;
  // A delivery candidate stays in the host. It is neither a tool result nor a write grant.
  onSandboxSuccess?: (offer: VerifiedSandbox) => void;
  sandboxOnly?: boolean;
  sandboxLookup?: ReturnType<typeof createHandbookLookup>;
  lookupHandbook?: (query: string, signal?: AbortSignal) => Promise<HandbookContext>;
  confirmClear?: ConfirmClear;
  openCalculator: (signal?: AbortSignal) => Promise<MCPToolHandle>;
}

export async function runAssistant(params: AssistantParams): Promise<AgentResult> {
  const log = params.log;
  const onEvent = params.onEvent;
  const startedAt = Date.now();
  let ended = false;
  const finish = (status: 'ok' | 'error', data: Record<string, unknown>): void => {
    // Close the run even on early local returns. A logger failure must leave the delivered outcome intact.
    if (ended) return;
    ended = true;
    log?.write('run_end', { status, durationMs: Date.now() - startedAt, ...data });
  };
  const finishLocal = (reason: string, answer: string) => {
    const result = localAnswer(answer);
    finish('ok', { route: 'sequence', reason, result });
    return result;
  };
  const privateOnly = params.sandboxOnly || params.sandbox?.access === 'inspect';
  const timeoutMs = assistantTimeout(params.options?.timeoutMs, !!params.sandbox, privateOnly);
  const bound = bindTimeoutSignal(params.signal, params.interaction ? undefined : timeoutMs);
  const signal = bound.signal;
  let session: CalculatorSession | undefined;
  let calculator: MCPToolHandle | undefined;
  try {
    throwIfAborted(signal);
    if (params.sequenceReview && (typeof params.sequenceReview.confirm !== 'function' || params.sequenceTrial)) {
      throw Error('Local sequence review requires a confirmation callback and cannot be combined with a trial.');
    }
    if (params.sequenceTrial && !isTrialProvider(params.provider.name)) throw Error('Sequence trials require a simulated model.');
    checkProvider(params.provider, params.options?.vision);
    const text = localText(params.language);
    if (!params.intent.trim()) throw Error(text.emptyRequest);
    const { checkpoint } = params;
    if (params.interaction) {
      // The old trial executor and its natural-language shortcuts are never
      // consulted on this path, even if a provider or tool fails.
      if (privateOnly || params.sequenceTrial) throw Error('Invalid interactive task configuration.');
      const result = await runInteraction(params, params.interaction);
      finish('ok', { route: 'interaction', result });
      return result;
    }
    const sandbox = params.sequenceReview && !params.sequenceTrial && !deviceDisabled(params.options)
      ? params.sandbox : undefined;
    if (privateOnly && !sandbox) {
      const result = { ...localAnswer(text.sandbox.unavailable), status: 'rejected' as const,
        ...(deviceDisabled(params.options) && { deviceBlocked: true as const }) };
      finish('ok', { route: 'sandbox', result });
      return result;
    }
    const unavailable = () => {
      const result = localAnswer(text.unavailable);
      finish('ok', { route: 'unavailable', result });
      return result;
    };
    // Keep legacy commands local. Let the model distinguish guided practice
    // from requests to operate the calculator.
    if (/^\/(?:tutor|manual)\b/i.test(params.intent.trim())) return unavailable();
    if (/^(?:\/objects|查看对象|对象列表)(?:\s*#\d+)?$/i.test(params.intent.trim())) {
      return finishLocal('objects_unavailable', text.objects);
    }
    if (!privateOnly && params.intent.trim().toLowerCase() === '/recap') {
      const result = localAnswer(recap(checkpoint, params.language).answer);
      finish('ok', { route: 'recap', result });
      return result;
    }
    // Frozen regression fixtures still exercise the former local commands.
    const { requestsClear, clearStack } = await import('./clear-stack.js');
    if (!privateOnly && requestsClear(params.intent)) {
      if (deviceDisabled(params.options)) {
        const result = { ...localAnswer(text.disabled), deviceBlocked: true as const };
        finish('ok', { route: 'no-device', result });
        return result;
      }
      calculator = await abortable(params.openCalculator(signal), signal);
      session = new CalculatorSession(calculator);
      await session.lock(lockTtlMs(timeoutMs), signal);
      checkpoint?.begin(params.intent);
      const tools = checkpoint?.wrap(session.tools) ?? session.tools;
      const result = await clearStack(tools, params.confirmClear ?? (async () => false), signal, undefined, params.language);
      checkpoint?.finish(result.verified);
      finish('ok', { route: 'clear', result });
      return result;
    }

    if (/^(?:取消|停止|\/cancel|\/stop)$/i.test(params.intent.trim())) {
      if (!privateOnly) {
        checkpoint?.sequence.cancel();
        checkpoint?.setSequenceQuestion();
      }
      return finishLocal('cancelled', text.cancelled);
    }
    const reviewer = params.sequenceReview;
    const resume = !privateOnly && /^(?:恢复任务|继续上次任务|\/resume)$/i.test(params.intent.trim());
    const previous = resume && reviewer ? checkpoint?.sequence.latest()?.trial : undefined;
    const trial = params.sequenceTrial ?? (reviewer ? previous?.reviewedSteps ? previous :
      { revision: randomUUID(), ready: true, cas: structuredClone(reviewer.cas) } : undefined);
    // Without a local reviewer, never open the calculator or expose raw keys to the model.
    if (!trial) throw Error('Calculator tasks require local sequence review or an isolated trial.');
    const turn = openSequenceTurn(checkpoint, structuredClone(trial), resume, params.intent);
    if (!turn) {
      const result = { ...localAnswer(text.noTask), status: 'rejected' as const };
      finish('ok', { route: 'sequence', result });
      return result;
    }
    // Resume from the locally saved request. Client history cannot restore a task or authorize input.
    const intent = turn.resume?.trial.task?.permit.intent ?? params.intent;
    // Opening a task never runs a query. Create the shared reader only on first use.
    let reader = params.sandboxLookup;
    const sandboxLookup: AssistantParams['sandboxLookup'] = reader ?? (sandbox && !params.lookupHandbook
      ? request => (reader ??= createHandbookLookup({ signal, isCurrent: turn.current }))(request)
      : undefined);
    const { runSequenceLoop } = await import('./sequence/loop.js');
    const result = await runSequenceLoop({ ...params, intent, turn, sequenceTrial: trial, signal,
      sandbox, sandboxOnly: privateOnly, sandboxLookup });
    finish('ok', { route: result.sandbox ? 'sandbox' : 'sequence', result });
    return result;
  } catch (error) {
    const timedOut = isTimeoutReason(signal?.reason);
    const reported = timedOut && !(error instanceof RunStopped) ? signal?.reason : error;
    const stopped = reported instanceof RunStopped || isAbortError(reported) || signal?.aborted;
    try {
      if (stopped && session?.acquired && calculator) {
        await session.close();
        session = undefined;
        await reportStop(calculator, reported, onEvent, params.language);
      } else if (stopped) {
        onEvent?.(stopEvent(reported, params.language));
      }
    } finally {
      // A disconnected page may miss the stop event. Preserve the original abort reason.
      finish('error', { error: errorRecord(reported) });
    }
    throw reported;
  } finally {
    await session?.close();
    bound.dispose();
  }
}

function stopEvent(error: unknown, language?: Language) {
  const code = error instanceof RunStopped ? error.reason : 'cancelled';
  const keys = error instanceof RunStopped ? [...error.keys] : [];
  // The abort cause belongs in the run log. Only confirmed keys belong in the stop notice.
  const text = localText(language).stop;
  const message = text[code] + (keys.length ? text.keys(keys) : '');
  return { type: 'cancelled', code, keys, message } as const;
}

async function reportStop(
  mcp: MCPToolHandle,
  error: unknown,
  onEvent: AgentParams['onEvent'],
  language?: Language,
): Promise<void> {
  let displayText: string | undefined;
  let stack: { objectType?: string; text?: string } | undefined;
  try {
    // Bound the final read separately so an unresponsive host cannot delay the stop event indefinitely.
    const signal = AbortSignal.timeout(500);
    const tools = await abortable(mcp.listTools(signal), signal);
    const evidence = await abortable(readBack(mcp, 0, signal, {
      checkIdle: tools.some(t => t.name === 'get_status'), timeoutMs: 500, language,
    }), signal);
    displayText = evidence.displayText;
    stack = evidence.stack;
  } catch {
    // Report the stop reason to the UI even if readback failed.
  }
  onEvent?.({
    ...stopEvent(error, language),
    ...(displayText !== undefined ? { displayText } : {}),
    ...(stack !== undefined ? { stack } : {}),
  });
}
