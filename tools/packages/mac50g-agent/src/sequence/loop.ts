import { abortable, isAbortError, isTimeoutReason, RunStopped, throwIfAborted } from '../abort.js';
import { deviceDisabled, type AgentResult } from '../agent.js';
import { compactMessages } from '../context.js';
import { boundTranscript, routeUserContent, sequenceHistory } from '../history.js';
import { status } from '../language.js';
import { DEFAULT_MAX_ITERATIONS } from '../limits.js';
import type { ConversationMessage } from '../providers/provider.js';
import { ModelError } from '../providers/models.js';
import { requestModel, observeTool } from '../run-steps.js';
import { localAnswer, recap } from '../recap.js';
import { sequenceSystemPrompt } from '../system-prompt.js';
import { verifySequenceTask, type TaskReview, type TaskStatus, type TaskVerdict } from '../task-verification.js';
import { createTrialController, type TrialParams } from './controller.js';
import { dialogueTools, finishClaim, finishWithSupplement, pause, question, read, relation } from './dialogue.js';
import { MAX_SEQUENCE_STEPS, sequenceToolAfter } from './input.js';
import { reviewGuidance } from './review.js';
import type { SequenceResult } from './result.js';
import { sequenceTrace } from './trace.js';

export async function runSequenceLoop(params: TrialParams): Promise<AgentResult> {
  const { signal, language, onEvent, options, checkpoint, intent } = params;
  const keys: string[] = [];
  const controller = createTrialController(params, keys);
  const pending = checkpoint?.sequenceQuestion();
  const transcript = boundTranscript(params.history);
  const history = routeUserContent(intent, transcript);
  const reviewing = !!params.sequenceReview;
  let resolving = reviewing && !!pending && !params.turn.resume;
  // 复盘只能作为本轮的首个动作。即使设备拒绝了提案也不能改用上次记录收尾。
  let canRecap = reviewing && !params.turn.resume;
  let joinedReply = false;
  const content = pending ? JSON.stringify({ pending, current: history }) : history;
  const messages: ConversationMessage[] = [{ role: 'user', content }];
  const system = sequenceSystemPrompt(language) + (reviewing ? '\n' + reviewGuidance(params.sequenceTrial.cas) : '');
  const used = new Set<string>();
  const max = Math.min(options?.maxIterations ?? DEFAULT_MAX_ITERATIONS, DEFAULT_MAX_ITERATIONS);
  let last: SequenceResult | undefined;
  let explicitRead = false;
  let passive: Awaited<ReturnType<typeof controller.readDisplay>>;
  let calls = 0, stalled = 0, corrections = 0;
  let correctingClaim = false;
  let supplement: TaskVerdict | undefined;
  let completedSteps = 0;
  let requestedSupplement = false;
  let trace = sequenceTrace(params.log);
  trace?.decision('task_context', 'ok', {
    access: controller.access, reviewing, pending: pending ?? null, resolving, maxIterations: max,
    resume: !!params.turn.resume, reference: !!params.turn.reference,
    confirmedSteps: params.turn.resume?.progress.steps.length, uncertain: !!params.turn.resume?.progress.uncertain,
  });
  const english = language === 'en';
  const interrupted = english ? 'The task is incomplete. No more keys will be sent.' : '任务尚未完成，已停止后续按键。';

  function finish(state: TaskStatus, answer: string, reason = answer, review?: TaskReview): AgentResult {
    const snapshot = explicitRead ? passive ?? controller.initial() : undefined;
    const top = (last ? last.stack : snapshot?.stack)?.levels[0];
    const displayText = (last ? last.display : snapshot?.frame?.display)?.text;
    const evidence = {
      ...review,
      status: state, verified: state === 'verified', mismatch: state === 'mismatch',
      readBack: !!(last ? last.stack || last.display : snapshot?.stack), displayText,
      stack: top ? { objectType: top.type, text: top.value ?? undefined } : undefined,
    };
    if (params.turn.current() && (keys.length || params.turn.resume)) {
      checkpoint?.finish(evidence.verified);
      if (evidence.verified) checkpoint?.sequence.verify(params.sequenceTrial.revision);
    }
    trace?.decision('finish', state, { reason, calls, stalled, corrections, readBack: evidence.readBack,
      completion: review?.completion });
    onEvent?.({ type: 'evidence', ...structuredClone(evidence), reason });
    return { ...evidence, answer, keys, toolCallCount: calls };
  }

  const stop = (reason: string) => finish(keys.length || (params.turn.resume && explicitRead) ? 'partial' : 'rejected', reason);
  function invalid(code = 'invalid_arguments') {
    trace?.decision('proposal', 'rejected', { error: { code } });
    if (supplement) return finish(supplement.status, supplement.answer, supplement.reason, supplement.review);
    return stop(english ? 'Invalid or incomplete action. Execution stopped.' : '模型未给出完整、有效的单一操作，已停止。');
  }
  try {
    if (params.turn.resume || params.turn.reference) {
      // 先短暂持锁双读，解锁后才向模型交付现场。拒绝时不让模型猜测或自行重建旧计划。
      if (deviceDisabled(options)) {
        return { ...finish('rejected', english ? 'Device access is disabled.' : '设备已禁用。'), deviceBlocked: true };
      }
      const scene = await controller.observe();
      const progress = controller.progress();
      if (!scene || !progress || !controller.current()) {
        const uncertain = !!params.turn.resume?.progress.uncertain;
        return finish(uncertain ? 'unknown' : 'rejected', english
          ? 'The previous device state could not be verified. No keys sent.'
          : '无法确认上次的设备现场、原对象或纸带，未发送按键。');
      }
      completedSteps = progress.steps.length;
      explicitRead = true;
      messages[0] = { role: 'user', content: sequenceHistory(intent, progress, params.turn.resume?.initial ?? scene) };
    }
    for (let iteration = 1; iteration <= max; iteration++) {
      trace = sequenceTrace(params.log, iteration);
      throwIfAborted(signal);
      if (!controller.current()) return stop(interrupted);
      const observed = !!last || explicitRead;
      const proof = controller.evidence();
      const complete = !!proof;
      // 只有主动报告缺项并通过原回执核验后，才给一轮补提案机会。纠错、只读和恢复均不能另增操作。
      const claimOnly = !supplement && (correctingClaim || reviewing && complete && (keys.length > 0 || !!params.turn.resume));
      const canSupplement = reviewing && !params.turn.resume && !correctingClaim && !requestedSupplement &&
        !!proof?.execution && proof.execution.summary.steps < MAX_SEQUENCE_STEPS && iteration + 2 <= max;
      const tools = supplement ? [sequenceToolAfter(completedSteps)] : dialogueTools({ access: controller.access, observed, complete,
        resolving, canRecap, execution: proof?.execution, canSupplement, completedSteps })
        .filter(tool => !claimOnly || tool.name === 'finish_task');
      if (iteration === 1) params.log?.write('agent_setup', { system, tools, mode: 'sequence' });
      onEvent?.(status('thinking', language));
      // 推理与未核准的答复都不能直接流到最终答案，保留供应商回放字段供下一轮使用。
      const context = checkpoint ? compactMessages(messages, 1, checkpoint) : messages.slice();
      if (checkpoint) trace?.context(messages, context);
      if (pending && !resolving && observed && !params.turn.resume && !params.turn.reference) {
        // 只按已确认的续接关系重呈原题。早先 resolve_turn 回执可能已被压缩，新题不得混入旧待办。
        context[0] = { role: 'user', content: routeUserContent(controller.request(), transcript) };
      }
      const { response, streamedText } = await abortable(requestModel(params,
        { phase: 'agent', iteration, recovery: stalled > 0 }, {
          system, tools, signal, messages: context,
        }), signal);
      throwIfAborted(signal);
      if (!controller.current()) return stop(interrupted);
      if (claimOnly && response.kind === 'final' && response.text.trim() &&
          corrections < Math.min(1, options?.verificationRetries ?? 1) && iteration < max) {
        // 没有结构化声明时，仅用同一份可信回执重试一次。忽略未核实的散文，也不把它传给下一轮。
        corrections++;
        stalled++;
        correctingClaim = true;
        trace?.decision('retry_claim', 'retry', { reason: 'missing_finish_task', corrections, stalled });
        messages.push({ role: 'user', content: '请只调用 finish_task，对照原题逐项引用回执，提交完整核对和给用户的回答。' });
        continue;
      }
      if (response.kind !== 'tool_calls' || response.calls.length !== 1) return invalid('expected_one_call');
      const [call] = response.calls;
      if (!call.id?.trim() || used.has(call.id)) return invalid('invalid_call_id');
      trace = sequenceTrace(params.log, iteration, call.id);
      if (!tools.some(tool => tool.name === call.name)) return invalid('tool_not_available');
      used.add(call.id);
      calls++;
      messages.push({ role: 'assistant', content: streamedText, toolCalls: response.calls, replay: response.replay });
      const args = call.arguments;

      if (call.name === 'resolve_turn') {
        const parsed = relation.safeParse(args);
        if (!resolving || !parsed.success) return invalid();
        resolving = false;
        joinedReply = parsed.data.action === 'continue';
        if (joinedReply) controller.joinPending();
        trace?.decision('resolve_turn', 'ok', { action: parsed.data.action, access: controller.access });
        messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name,
          content: JSON.stringify({ original: joinedReply ? pending!.original + '\n' + intent : intent }) });
        continue;
      }
      canRecap = false;
      if (call.name === 'pause_request') {
        const parsed = pause.safeParse(args);
        if (!parsed.success) return invalid();
        trace?.decision('pause_request', 'paused', { reason: parsed.data.reason });
        if (parsed.data.reason === 'cancel') {
          checkpoint?.sequence.cancel();
          checkpoint?.setSequenceQuestion();
          return stop(english ? 'Pending task cancelled.' : '已取消待办。');
        }
        return stop(keys.length ? interrupted : english ? 'This request is paused. Only calculator operations are available.'
          : '本次请求已暂停。当前仅支持计算器操作，不能只执行混合请求的一部分。');
      }
      if (call.name === 'ask_user') {
        const parsed = question.safeParse(args);
        if (!parsed.success || keys.length || params.turn.resume) return invalid();
        // 未确定是否续接时只更新追问，避免把无关文字并入下次审阅的原题。
        const joined = pending && pending.original + '\n' + intent;
        const continued = joined && (joinedReply || params.sequenceTrial.continuation || params.sequenceTrial.task?.permit.intent === joined);
        const original = resolving && pending ? pending.original : continued ? joined : intent;
        checkpoint?.setSequenceQuestion({ original, question: parsed.data.question });
        trace?.decision('ask_user', 'awaiting_confirmation', { saved: !!checkpoint, original, question: parsed.data.question });
        return finish('awaiting_confirmation', parsed.data.question);
      }
      if (call.name === 'finish_task') {
        const parsed = (canSupplement ? finishWithSupplement : finishClaim).safeParse(args);
        if (passive?.issue === 'shutdown' && !keys.length) {
          // 只读关机状态没有栈和纸带，不能把空申报核验为计算成功。
          if (!parsed.success || parsed.data.values.length || parsed.data.prints) return invalid();
          return stop(english ? 'The calculator is off. No keys sent.' : '计算器已关机，本次未发键。');
        }
        // 被动读屏没有计算步骤和打印回执。与执行后的核对共用声明协议，但不能把旧值标为本次计算。
        const readOnly = reviewing && passive?.stack && !keys.length && !params.turn.resume
          ? { levels: passive.stack.levels, prints: 0, display: !!passive.frame?.display } : undefined;
        const evidence = readOnly ?? proof;
        const verdict = evidence && parsed.success ? verifySequenceTask(parsed.data, evidence, language) : undefined;
        trace?.decision('finish_task', verdict?.status ?? 'insufficient', {
          claim: parsed.data, source: readOnly ? 'passive' : 'sequence',
          reason: !parsed.success ? 'invalid_claim' : !evidence ? 'missing_evidence' : verdict?.reason,
          completion: verdict?.review?.completion, evidence: evidence && { levels: evidence.levels, prints: evidence.prints },
        });
        if (verdict?.verified) {
          if (canSupplement && parsed.data && 'requestSupplement' in parsed.data && parsed.data.requestSupplement === true &&
              verdict.review?.completion === 'partial') {
            // 缺项声明不是授权。保留本次核对，以便用户拒绝或提案不合法时仍能解释已确认的结果。
            supplement = verdict;
            requestedSupplement = true;
            trace?.decision('supplement', 'pending', { completedSteps });
            messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name,
              content: '只用 execute_sequence 提交漏做的新增步骤供再次审阅。不得重放已完成的步骤、打印或随机生成。' });
            continue;
          }
          if (keys.length || params.turn.resume) checkpoint?.setSequenceQuestion();
          return finish(readOnly ? 'readback' : verdict.status, verdict.answer, verdict.reason, verdict.review);
        }
        if (++corrections > Math.min(1, options?.verificationRetries ?? 1) || iteration >= max) {
          if (verdict) return finish(verdict.status, verdict.answer, verdict.reason);
          return !parsed.success ? invalid('invalid_claim') : stop(interrupted);
        }
        // 已有完整设备回执或只读声明只可更正答复，不重新开放写入。未到达许可目标时仍可按原授权补后缀。
        correctingClaim = !!evidence;
        messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name,
          content: !parsed.success ? '请按 finish_task 结构补全 values、prints、逐项 checks 及给用户的 answer。'
            : verdict?.reason ?? '目标还未全部核实，请按原题与现有回执检查缺项。' });
        stalled++;
        trace?.decision('retry_claim', 'retry', { reason: 'unverified_claim', corrections, stalled });
        continue;
      }
      if (call.name === 'read_recap') {
        if (!read.safeParse(args).success) return invalid();
        // 仅由模型选择复盘。记录直接交付用户，不开设备、不把记录当作下一轮输入或授权。
        const { available, answer } = recap(checkpoint);
        await observeTool(params, { phase: 'agent', iteration }, { id: call.id, name: call.name, args: {} },
          async () => ({ available }));
        trace?.decision('finish', 'recap', { available, calls });
        return { ...localAnswer(answer), toolCallCount: calls };
      }
      if (deviceDisabled(options)) {
        return { ...finish('rejected', english ? 'Device access is disabled.' : '设备已禁用，本次未操作计算器。'),
          deviceBlocked: true };
      }
      if (call.name === 'read_calculator') {
        if (!read.safeParse(args).success) return invalid();
        const scene = await controller.readDisplay(trace);
        if (reviewing) passive = scene;
        if (reviewing && scene?.issue === 'shutdown') {
          // 被动读屏绝不代按 ON，也不能把未读到的栈表示成空栈。提案仍须另行审阅。
          const view = await observeTool(params, { phase: 'agent', iteration }, { id: call.id, name: call.name, args: {} },
            async () => ({ shutdown: true, stack: null, display: null }));
          explicitRead = true;
          messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name, content: JSON.stringify(view) });
          continue;
        }
        if (!scene?.stack || scene.issue || !scene.frame?.display) return stop(interrupted);
        explicitRead = true;
        const view = await observeTool(params, { phase: 'agent', iteration }, { id: call.id, name: call.name, args: {} },
          async () => ({ stack: scene.stack, display: scene.frame!.display }));
        messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name,
          content: [{ type: 'text', text: JSON.stringify(view) }, scene.frame.lcd] });
        continue;
      }
      if (call.name !== 'execute_sequence') return invalid();
      const { event, message } = await controller.execute(call, iteration, !!supplement);
      messages.push(message);
      throwIfAborted(signal);
      const result = event.result;
      if (supplement) {
        trace?.decision('supplement', result.status, { error: result.status === 'completed' ? undefined : result.error });
        if (result.status === 'rejected' && controller.current()) {
          // 补提案未产生写入。只交付原本已经核实的部分答复，不把此前已执行的步骤说成零输入。
          checkpoint?.setSequenceQuestion();
          return finish(supplement.status, supplement.answer, result.error.message, supplement.review);
        }
        supplement = undefined;
      }
      if (result.status === 'rejected') {
        if (result.error.wake === 'unknown') return finish('unknown', result.error.message);
        // 拒绝时没有发题目按键。不能让空回执抹掉上一段的真实栈，也不能把基线当成执行结果。
        // 保留短路顺序。已封锁的任务不再消耗纠错次数。
        const reason = controller.blocked() ? 'blocked' : ++stalled >= 2 ? 'stalled' : iteration === max ? 'budget' : undefined;
        trace?.decision('sequence_rejected', reason ? 'rejected' : 'retry', {
          reason: reason ?? 'retry_before_input', stalled, limit: 2, error: result.error,
        });
        if (reason) return stop(result.error.message);
        continue;
      }
      passive = undefined;
      last = result;
      if (last.status === 'unknown') return finish('unknown', last.error.message);
      if (last.status === 'interrupted') return finish('partial', last.error.message);
      // 预算展示只计已确认的设备步骤。拒绝的草稿和收尾声明不占步数。
      completedSteps += last.executed;
      if (controller.stagnant() && !controller.evidence()) {
        trace?.decision('progress', 'rejected', { reason: 'repeated_scene' });
        return stop(interrupted);
      }
      stalled = 0;
    }
    return stop(english ? 'Response budget exhausted.' : '模型响应预算已用完，未确认任务完成。');
  } catch (error) {
    if (signal?.aborted || isAbortError(error) || error instanceof RunStopped) {
      const code = error instanceof RunStopped ? error.reason : isTimeoutReason(signal?.reason) ? 'timeout' : 'cancelled';
      trace?.decision('finish', code, { error: { code }, calls, stalled, corrections });
      throw new RunStopped(code === 'timeout' ? '任务超时，已停止输入。' : '任务已中止。', code, keys);
    }
    if (error instanceof ModelError) {
      trace?.decision('model', 'error', { error: { code: error.code } });
      if (reviewing && keys.length) {
        const note = english ? 'Calculator input was sent. Check the stack and paper before retrying.'
          : '已经向计算器发送按键。请先核对栈和纸带，勿直接重复执行。';
        return stop(error.localized(language) + ' ' + note);
      }
      return stop(error.localized(language));
    }
    if (error instanceof Error && 'reason' in error && error.reason === 'budget') {
      trace?.decision('model', 'error', { error: { code: 'budget' } });
      return stop(english ? 'Model budget exhausted.' : '模型预算耗尽，已停止。');
    }
    throw error;
  }
}
