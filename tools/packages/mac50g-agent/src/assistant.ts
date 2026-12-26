import { randomUUID } from 'node:crypto';
import { checkProvider } from './providers/models.js';
import { openSequenceTurn } from './resume.js';
import { runSequenceLoop } from './sequence/loop.js';
import { localAnswer, recap } from './recap.js';
import { clearStack, requestsClear, type ConfirmClear } from './clear-stack.js';
import { status, type Language } from './language.js';
import { abortable, bindTimeoutSignal, isAbortError, isTimeoutReason, RunStopped, throwIfAborted } from './abort.js';
import { isDeepStrictEqual } from 'node:util';
import { isTrialProvider } from './sequence/dialogue.js';
import { deviceDisabled, type AgentParams, type AgentResult } from './agent.js';
import { CalculatorSession } from './calculator-session.js';
import { DEFAULT_TIMEOUT_MS, lockTtlMs } from './limits.js';
import { readBack } from './verify.js';
import { errorRecord } from './conversation-log.js';
import type { MCPToolHandle } from './mcp-client.js';
import { emptyHandbook, type HandbookContext } from './handbook-content.js';
import { traceHandbook } from './handbook-trace.js';
import { observeTool } from './run-steps.js';

export interface AssistantParams extends AgentParams {
  // Only the host can inject an isolated trial. Request JSON, history,
  // and tool arguments cannot restore one.
  sequenceTrial?: import('./sequence/dialogue.js').SequenceTrial;
  // The provider may propose operations. Only an in-process callback can approve them, never client JSON.
  sequenceReview?: import('./sequence/review.js').SequenceReview;
  lookupHandbook?: (query: string, signal?: AbortSignal) => Promise<HandbookContext>;
  confirmClear?: ConfirmClear;
  openCalculator: (signal?: AbortSignal) => Promise<MCPToolHandle>;
}

async function retrieveHandbook(params: AssistantParams, signal?: AbortSignal) {
  const lookup = params.lookupHandbook;
  if (!lookup) return;
  params.onEvent?.(status('manual', params.language));
  const tool = { id: 'original-handbook', name: 'search_hp50g_manual', args: { query: params.intent } };
  let context: HandbookContext | undefined;
  await observeTool(params, { phase: 'manual' }, tool, async () => {
    try {
      throwIfAborted(signal);
      context = await abortable(lookup(params.intent, signal), signal);
      throwIfAborted(signal);
    } catch (error) {
      if (!signal?.aborted) throw error;
      context = emptyHandbook(['cancelled']);
    }
    traceHandbook(params.log, context, params.intent);
    // Tool cards and evaluations get sources, fallback reasons, and usage.
    // Keep raw images and local paths private.
    return context.summary;
  });
  throwIfAborted(signal);
  return context;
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
  const timeoutMs = params.options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const bound = bindTimeoutSignal(params.signal, timeoutMs);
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
    if (!params.intent.trim()) throw Error('请求不能为空。');
    const { checkpoint } = params;
    const unavailable = () => {
      const result = localAnswer(params.language === 'en'
        ? 'Manual Q&A and guided practice are temporarily unavailable. Only calculator tasks are supported.'
        : '手册问答和导师跟练已暂停。当前仅支持计算器操作。');
      finish('ok', { route: 'unavailable', result });
      return result;
    };
    // Keep legacy commands local. Let the model distinguish guided practice
    // from requests to operate the calculator.
    if (/^\/(?:tutor|manual)\b/i.test(params.intent.trim())) return unavailable();
    if (/^(?:\/objects|查看对象|对象列表)(?:\s*#\d+)?$/i.test(params.intent.trim())) {
      return finishLocal('objects_unavailable', '旧版对象列表已停用。可用 /recap 查看本会话上次实际按键记录。');
    }
    if (params.intent.trim().toLowerCase() === '/recap') {
      const result = localAnswer(recap(checkpoint).answer);
      finish('ok', { route: 'recap', result });
      return result;
    }
    // Clearing the stack needs separate local confirmation. Tools,
    // history, and trial grants cannot trigger it.
    if (requestsClear(params.intent)) {
      if (deviceDisabled(params.options)) {
        const result = { ...localAnswer(params.language === 'en'
          ? 'Device access is disabled. No calculator actions were taken.'
          : '设备已禁用，本次未操作计算器。'), deviceBlocked: true as const };
        finish('ok', { route: 'no-device', result });
        return result;
      }
      calculator = await abortable(params.openCalculator(signal), signal);
      session = new CalculatorSession(calculator);
      await session.lock(lockTtlMs(timeoutMs), signal);
      checkpoint?.begin(params.intent);
      const tools = checkpoint?.wrap(session.tools) ?? session.tools;
      const result = await clearStack(tools, params.confirmClear ?? (async () => false), signal);
      checkpoint?.finish(result.verified);
      finish('ok', { route: 'clear', result });
      return result;
    }

    if (/^(?:取消|停止|\/cancel|\/stop)$/i.test(params.intent.trim())) {
      checkpoint?.sequence.cancel();
      checkpoint?.setSequenceQuestion();
      return finishLocal('cancelled', params.language === 'en' ? 'Cancelled.' : '已取消待办。');
    }
    const reviewer = params.sequenceReview;
    const resume = /^(?:恢复任务|继续上次任务|\/resume)$/i.test(params.intent.trim());
    const previous = resume && reviewer ? checkpoint?.sequence.latest()?.trial : undefined;
    const trial = params.sequenceTrial ?? (reviewer ? previous?.reviewedSteps ? previous :
      { revision: randomUUID(), ready: true, cas: structuredClone(reviewer.cas) } : undefined);
    // Without a local reviewer, never open the calculator or expose raw keys to the model.
    if (!trial) throw Error('Calculator tasks require local sequence review or an isolated trial.');
    const before = structuredClone(trial);
    const turn = openSequenceTurn(checkpoint, before, resume, params.intent);
    if (!turn) {
      const answer = params.language === 'en' ? 'No matching task. No keys sent.' : '没有匹配的可续做任务或已核实对象，未发送按键。';
      const result = { ...localAnswer(answer), status: 'rejected' as const };
      finish('ok', { route: 'sequence', result });
      return result;
    }
    // Resume from the locally saved request. Client history cannot restore a task or authorize input.
    const intent = turn.resume?.trial.task?.permit.intent ?? params.intent;
    const handbook = await retrieveHandbook({ ...params, intent }, signal);
    if (!turn.current() || !isDeepStrictEqual(before, trial)) {
      return finishLocal('task_changed',
        params.language === 'en' ? 'The task has changed. No keys sent.' : '任务已变更，未发送按键。');
    }
    if (handbook?.parts.some(part => part.type === 'image')) checkProvider(params.provider, true);
    const result = await runSequenceLoop({ ...params, intent, turn, sequenceTrial: trial, handbook, signal });
    finish('ok', { route: 'sequence', result });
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
  const english = { cancelled: 'Cancelled.', timeout: 'Task timed out.', iterations: 'Iteration limit reached.' };
  const message = language === 'en'
    ? english[code] + (keys.length ? ' Keys sent: ' + keys.join(' ') : '')
    : error instanceof Error ? error.message : '已取消';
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
      checkIdle: tools.some(t => t.name === 'get_status'), timeoutMs: 500,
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
