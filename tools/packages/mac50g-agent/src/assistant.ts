import { randomUUID } from 'node:crypto';
import { checkProvider } from './providers/models.js';
import { preparePlan } from './planning/prepare.js';
import { ask, candidateRoles, questionsFor, resolvePrompt, resolveReply, resolveTool, type PendingRequest } from './planning/dialogue.js';
import { interpretationPrompt, interpretationTool, type Understanding } from './planning/intent.js';
import { openSequenceTurn, resumeMatrix } from './resume.js';
import { resolveTurn, type ObjectPlan } from './object-plan.js';
import { localAnswer, recap } from './recap.js';
import { clearStack, requestsClear, type ConfirmClear } from './clear-stack.js';
import { status, type Language } from './language.js';
import { searchManual, type ManualSearchResult } from './manual-search.js';
import { abortable, bindTimeoutSignal, isAbortError, isTimeoutReason, RunStopped, throwIfAborted } from './abort.js';
import { isDeepStrictEqual } from 'node:util';
import { isTrialProvider } from './sequence/dialogue.js';
import { blockedResult, deviceDisabled, runIsolatedAgent, runResolvedAgent, type AgentParams, type AgentResult } from './agent.js';
import { CalculatorSession } from './calculator-session.js';
import { boundTranscript, routeUserContent } from './history.js';
import { DEFAULT_MAX_ITERATIONS, DEFAULT_TIMEOUT_MS, lockTtlMs } from './limits.js';
import { readBack } from './verify.js';
import { errorRecord } from './conversation-log.js';
import type { MCPToolHandle } from './mcp-client.js';
import { emptyHandbook, type HandbookContext } from './handbook-content.js';
import { traceHandbook } from './handbook-trace.js';
import { observeTool, requestModel } from './run-steps.js';

export { searchManual, type ManualSearchResult };

export type AssistantParams = Omit<AgentParams, 'mcp' | 'understanding' | 'preparedPlan' | 'handbook'> & {
  // 隔离评测由本机注入，不能从请求 JSON、对话或工具参数恢复。
  sequenceTrial?: import('./sequence/dialogue.js').SequenceTrial;
  // 供应商可自主提案，但签发权只接受进程内的确认函数。客户端 JSON 不能提交审批。
  sequenceReview?: import('./sequence/review.js').SequenceReview;
  lookupHandbook?: (query: string, signal?: AbortSignal) => Promise<HandbookContext>;
  confirmClear?: ConfirmClear;
  openCalculator: (signal?: AbortSignal) => Promise<MCPToolHandle>;
};

async function retrieveHandbook(params: AssistantParams, signal?: AbortSignal) {
  const lookup = params.lookupHandbook;
  if (!lookup || ['react', 'no-rag'].includes(params.options?.variant ?? '')) return;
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
    // 工具卡和评测只记录来源、降级原因和用量，不传播原始图像或本机路径。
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
    // 本机提前返回也要关闭运行。记录回调自身抛错时不能再覆盖已交付的终态。
    if (ended) return;
    ended = true;
    log?.write('run_end', { status, durationMs: Date.now() - startedAt, ...data });
  };
  const finishLocal = (route: 'sequence' | 'resume', reason: string, answer: string) => {
    const result = localAnswer(answer);
    finish('ok', { route, reason, result });
    return result;
  };
  const timeoutMs = params.options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxIterations = params.options?.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const bound = bindTimeoutSignal(params.signal, timeoutMs);
  const signal = bound.signal;
  let session: CalculatorSession | undefined;
  let calculator: AgentParams["mcp"] | undefined;
  try {
    throwIfAborted(signal);
    if (params.sequenceReview && (typeof params.sequenceReview.confirm !== 'function' || params.sequenceTrial)) {
      throw Error('不能混用序列试验和本机提案审批');
    }
    if (params.sequenceTrial && !isTrialProvider(params.provider.name)) throw Error('序列试验只允许模拟模型');
    checkProvider(params.provider, params.options?.vision);
    const { checkpoint } = params;
    // 保留无设备的理解、检索与追问；恢复和普通执行都必须在打开客户端前结束。
    const blocked = () => {
      const result = blockedResult(params.language);
      finish('ok', { route: 'no-device', result });
      return result;
    };
    const unavailable = () => {
      const result = localAnswer(params.language === 'en'
        ? 'Manual Q&A and guided practice are temporarily unavailable. Only calculator tasks are supported.'
        : '手册问答和导师跟练已暂停。当前仅支持计算器操作。');
      finish('ok', { route: 'unavailable', result });
      return result;
    };
    // 旧版显式命令不进入模型或设备。自然语言由模型区分，避免把跟练当作代操作。
    if (/^\/(?:tutor|manual)\b/i.test(params.intent.trim())) return unavailable();
    const review = recap(params.intent, params.checkpoint);
    if (review) {
      checkpoint?.setPending();
      finish('ok', { route: 'recap', result: review });
      return review;
    }
    const reviewer = params.sequenceReview;
    const restoring = /^(?:恢复任务|继续上次任务|\/resume)$/i.test(params.intent.trim());
    const previous = restoring && reviewer ? checkpoint?.sequence.latest()?.trial : undefined;
    const trial = params.sequenceTrial ?? (reviewer ? previous?.reviewedSteps ? previous :
      { revision: randomUUID(), ready: true, cas: structuredClone(reviewer.cas) } : undefined);
    if (trial && !requestsClear(params.intent)) {
      const resume = restoring;
      if (/^(?:取消|停止|\/cancel|\/stop)$/i.test(params.intent.trim())) {
        checkpoint?.sequence.cancel();
        checkpoint?.setSequenceQuestion();
        checkpoint?.setPending();
        return finishLocal('sequence', 'cancelled', params.language === 'en' ? 'Cancelled.' : '已取消待办。');
      }
      const before = structuredClone(trial);
      const turn = openSequenceTurn(checkpoint, before, resume, params.intent);
      if (!turn) {
        const answer = params.language === 'en' ? 'No matching task. No keys sent.' : '没有匹配的可续做任务或已核实对象，未发送按键。';
        const result = { ...localAnswer(answer), status: 'rejected' as const };
        finish('ok', { route: 'sequence', result });
        return result;
      }
      // 续做只采用本机保存的原题。客户端提交的会话历史不参与恢复与授权。
      const intent = turn.resume?.trial.task?.permit.intent ?? params.intent;
      const handbook = await retrieveHandbook({ ...params, intent }, signal);
      if (!turn.current() || !isDeepStrictEqual(before, trial)) {
        return finishLocal('sequence', 'task_changed',
          params.language === 'en' ? 'The task has changed. No keys sent.' : '任务已变更，未发送按键。');
      }
      if (handbook?.parts.some(part => part.type === 'image')) checkProvider(params.provider, true);
      const result = await runIsolatedAgent({ ...params, intent, turn, sequenceTrial: trial, handbook, signal });
      finish('ok', { route: 'sequence', result });
      return result;
    }
    if (/^(?:恢复任务|继续上次任务|\/resume)$/i.test(params.intent.trim())) {
      checkpoint?.setPending();
      if (!checkpoint?.snapshot().intent) return finishLocal('resume', 'no_pending_task', '没有可恢复的任务。');
      if (deviceDisabled(params.options)) return blocked();
      const mcp = await abortable(params.openCalculator(signal), signal);
      calculator = mcp;
      if (checkpoint.hasContinuation()) {
        session = new CalculatorSession(mcp);
        await session.lock(lockTtlMs(timeoutMs), signal);
      }
      // 必须在获得写锁后再次检查现场。普通复核不申请写权限。
      const state = await checkpoint.resume(mcp, signal);
      const result = state.canContinue && session
        ? await resumeMatrix({ ...params, signal, checkpoint, mcp: session.tools })
        : localAnswer(state.reason);
      finish('ok', { route: 'resume', result });
      return result;
    }
    const history = boundTranscript(params.history);
    const clear = requestsClear(params.intent);
    const clarify = (answer: string, pending?: PendingRequest) => {
      if (pending) checkpoint?.setPending(pending);
      const result = localAnswer(answer);
      if (pending) result.status = 'awaiting_confirmation';
      finish('ok', { route: 'clarify', result });
      return result;
    };
    // 待答问题中的指代属于原任务。只有模型认定是新任务后，才可按旧对象编号重新核对。
    const pending = clear ? undefined : checkpoint?.pendingRequest();
    let turn: ReturnType<typeof resolveTurn> = clear || pending
      ? { intent: params.intent } : resolveTurn(params.intent, checkpoint);
    let understanding: Understanding | undefined;
    // 显式控制命令和本地对象引用无需检索。普通请求在澄清或理解之前只检索一次。
    const handbook = clear || 'answer' in turn || turn.plan ? undefined : await retrieveHandbook(params, signal);
    // 手册插图与 LCD 偏好无关。需要视觉时，在登记模型请求和预留费用前检查。
    if (handbook?.parts.some(part => part.type === 'image')) checkProvider(params.provider, true);
    const turnParams = { ...params, handbook, signal };
    const english = params.language === 'en' && !/\p{Script=Han}/u.test(pending?.facts.original ?? params.intent);
    if (pending) {
      const { response } = await requestModel(turnParams, { phase: 'resolve' }, {
        system: resolvePrompt, tools: [resolveTool], signal,
        messages: [{ role: 'user', content: JSON.stringify({ pending, candidates: candidateRoles(pending.facts), reply: params.intent }) }],
      });
      const reply = resolveReply(pending, params.intent, response);
      if (!reply) return clarify(ask(pending.questions), pending);
      if (reply.action === 'continue') {
        if (reply.pending.questions.length) return clarify(ask(reply.pending.questions), reply.pending);
        understanding = reply.pending.facts;
      } else if (reply.action === 'cancel') {
        checkpoint?.setPending();
        return clarify(english ? 'Cancelled.' : '已取消待澄清的任务。');
      } else {
        turn = resolveTurn(params.intent, checkpoint);
        // 待办与旧对象都可能被同一代词指代。模型判断为新题，也不能替用户选中历史对象。
        if ('plan' in turn && turn.plan && 'id' in turn.plan.input) {
          const ids = [...params.intent.matchAll(/#(\d+)/g)];
          if (ids.length !== 1 || Number(ids[0][1]) !== turn.plan.input.id) {
            const hint = english ? 'Specify the object number to use a previous value.'
              : '如要使用以前的对象，请明确给出对象编号。';
            return clarify(hint + '\n\n' + ask(pending.questions), pending);
          }
        }
      }
    }
    if ('answer' in turn) return clarify(turn.answer);
    let approved: ObjectPlan | undefined = turn.plan;
    const local = clear || !!approved;
    if (local) checkpoint?.setPending();
    const replacingPending = !local && !understanding && !!pending;
    if (!local && !understanding) {
      const messages = [{ role: 'user' as const, content: routeUserContent(params.intent, history) }];
      understanding = (await requestModel(turnParams, { phase: 'route', original: params.intent }, {
        system: interpretationPrompt, messages, tools: [interpretationTool], signal,
      })).understanding;
      if (!understanding) return clarify(english
        ? 'I could not validate the request. No calculator actions were taken.'
        : '无法核对模型提取的完整请求，本次未操作计算器。');
      // 确认可受理后才替换原待办。暂停的请求即使带追问，也不能在补参后变成计算任务。
      if (understanding.route === 'manual' || understanding.route === 'tutor') return unavailable();
      if (understanding.route === 'clarify' || understanding.questions?.length) {
        const questions = questionsFor(understanding);
        return clarify(ask(questions), { facts: understanding, questions });
      }
    }
    if (turn.manualOnly) return clarify(turn.manualOnly);
    if (!local && understanding?.route !== 'calculator') return unavailable();
    const intent = understanding?.original ?? params.intent;
    // 已从原文库检索时不再用旧库覆盖或补齐。未安装原文库的发布包保留既有手册能力。
    const lookupManual = handbook && handbook.summary.mode !== 'none' ? undefined
      : params.lookupManual ?? ((query, lookupSignal) =>
        searchManual(query, params.options?.skillsDir, true, lookupSignal ?? signal));
    let preparedPlan: AgentParams['preparedPlan'];
    if (understanding) {
      const planned = await preparePlan({ ...turnParams, lookupManual }, understanding);
      if ('questions' in planned) return clarify(ask(planned.questions), planned);
      if ('reason' in planned) {
        if (replacingPending || planned.terminal) checkpoint?.setPending();
        const retry = !planned.terminal && pending && understanding.turns?.length !== 1;
        return clarify(retry ? planned.reason + '\n\n' + ask(pending.questions) : planned.reason);
      }
      understanding = planned.facts;
      approved = planned.approved;
      preparedPlan = planned.preparedPlan;
    }
    if (deviceDisabled(params.options)) return blocked();
    const mcp = await abortable(params.openCalculator(signal), signal);
    calculator = mcp;
    session = new CalculatorSession(mcp);
    await session.lock(lockTtlMs(timeoutMs), signal);
    if (clear) {
      params.checkpoint?.begin(params.intent);
      const tools = params.checkpoint?.wrap(session.tools) ?? session.tools;
      const result = await clearStack(tools, params.confirmClear ?? (async () => false), signal);
      params.checkpoint?.finish(result.verified);
      finish('ok', { route: 'clear', result });
      return result;
    }
    const result = await runResolvedAgent({
      ...turnParams,
      intent, understanding, preparedPlan,
      mcp: session.tools,
      history,
      options: {
        ...params.options,
        autoPrepare: params.options?.autoPrepare ?? true,
        maxIterations,
        timeoutMs,
      },
      lookupManual,
    }, approved);
    finish('ok', { route: 'calculator', result });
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
      // 页面已经断开时停止通知可能失败，仍保留原始中止原因。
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
  mcp: AgentParams['mcp'],
  error: unknown,
  onEvent: AgentParams['onEvent'],
  language?: Language,
): Promise<void> {
  let displayText: string | undefined;
  let stack: { objectType?: string; text?: string } | undefined;
  try {
    // 停止后的补读也有独立上限，不能让卡住的宿主阻塞停止事件。
    const signal = AbortSignal.timeout(500);
    const tools = await abortable(mcp.listTools(signal), signal);
    const evidence = await abortable(readBack(mcp, 0, undefined, signal, {
      checkIdle: tools.some(t => t.name === 'get_status'), timeoutMs: 500,
    }), signal);
    displayText = evidence.displayText;
    stack = evidence.stack;
  } catch {
    // 读回失败时仍把停止原因交给界面。
  }
  onEvent?.({
    ...stopEvent(error, language),
    ...(displayText !== undefined ? { displayText } : {}),
    ...(stack !== undefined ? { stack } : {}),
  });
}
