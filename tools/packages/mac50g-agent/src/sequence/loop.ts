import { abortable, isAbortError, isTimeoutReason, RunStopped, throwIfAborted } from '../abort.js';
import { deviceDisabled, type AgentResult } from '../agent.js';
import { compactMessages } from '../context.js';
import { boundTranscript, routeUserContent, sequenceHistory } from '../history.js';
import { bothLanguages, localText, selectedText, status, type LocalizedText } from '../language.js';
import { DEFAULT_MAX_ITERATIONS } from '../limits.js';
import type { ConversationMessage } from '../providers/provider.js';
import { ModelError, ModelProposalError } from '../providers/models.js';
import { requestModel, observeTool } from '../run-steps.js';
import { localAnswer, recap } from '../recap.js';
import { sequenceFeedback, sequenceSystemPrompt } from '../system-prompt.js';
import { verifySequenceTask, type TaskReview, type TaskStatus, type TaskVerdict } from '../task-verification.js';
import { createTrialController, type TrialParams } from './controller.js';
import { dialogueTools, finishClaim, finishWithSupplement, pause, question, read, relation } from './dialogue.js';
import { MAX_SEQUENCE_STEPS, sequenceToolAfter } from './input.js';
import { reviewGuidance } from './review.js';
import type { SequenceResult } from './result.js';
import { sequenceTrace } from './trace.js';
import { SandboxController, type ProposalIssue } from '../sandbox/controller.js';
import { startSandbox } from '../sandbox/input.js';

export async function runSequenceLoop(params: TrialParams): Promise<AgentResult> {
  const { signal, language, onEvent, options, checkpoint, intent } = params;
  const keys: string[] = [];
  const controller = createTrialController(params, keys);
  const pending = params.sandboxOnly ? undefined : checkpoint?.sequenceQuestion();
  const transcript = boundTranscript(params.history);
  const history = routeUserContent(intent, transcript);
  const reviewing = !!params.sequenceReview;
  let resolving = reviewing && !!pending && !params.turn.resume;
  // Recap must come first. Even a rejected proposal cannot use an earlier run to finish this turn.
  let canRecap = reviewing && !params.turn.resume;
  let joinedReply = false;
  const content = pending ? JSON.stringify({ pending, current: history }) : history;
  const messages: ConversationMessage[] = [{ role: 'user', content }];
  // Choose the target before any foreground access. No rejected proposal or resume can change devices.
  const sandbox = reviewing && params.sandbox && !params.turn.resume && !params.turn.reference && !pending
    && !deviceDisabled(options) ? new SandboxController(params, params.sandbox) : undefined;
  const foregroundSystem = sequenceSystemPrompt(language) + (reviewing ? '\n' + reviewGuidance(params.sequenceTrial.cas) : '');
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
  const local = localText(language);
  const notice = (key: keyof typeof local.sequence) => bothLanguages(t => t.sequence[key]);
  const interrupted = notice('interrupted');

  function finish(state: TaskStatus, response: string | LocalizedText,
      detail?: { reason: string; reasonText?: LocalizedText; review?: TaskReview }): AgentResult {
    const answer = typeof response === 'string' ? response : selectedText(response, language);
    const reason = detail?.reason ?? answer;
    const reasonText = detail?.reasonText ?? (typeof response === 'string' ? undefined : response);
    const review = detail?.review;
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
    trace?.decision('finish', state, { reason, reasonText, calls, stalled, corrections, readBack: evidence.readBack,
      completion: review?.completion });
    onEvent?.({ type: 'evidence', ...structuredClone(evidence), reason });
    return { ...evidence, answer, keys, toolCallCount: calls };
  }

  const stop = (reason: string | LocalizedText) =>
    sandbox?.active ? sandbox.stop(calls, typeof reason === 'string' ? reason : selectedText(reason, language)) :
      finish(keys.length || (params.turn.resume && explicitRead) ? 'partial' : 'rejected', reason);
  function invalid(code = 'invalid_arguments') {
    trace?.decision('proposal', 'rejected', { error: { code } });
    if (sandbox?.active) return sandbox.stop(calls);
    if (supplement) return finish(supplement.status, supplement.answer, supplement);
    return stop(notice('invalidAction'));
  }
  try {
    if (params.sandboxOnly && !sandbox) return stop(local.sandbox.unavailable);
    if (params.turn.resume || params.turn.reference) {
      // Read twice under a short lock, then release before sharing state. On failure, never let the model
      // reconstruct an old plan.
      if (deviceDisabled(options)) {
        return { ...finish('rejected', notice('deviceDisabled')), deviceBlocked: true };
      }
      const scene = await controller.observe();
      const progress = controller.progress();
      if (!scene || !progress || !controller.current()) {
        const uncertain = !!params.turn.resume?.progress.uncertain;
        return finish(uncertain ? 'unknown' : 'rejected', notice('staleResume'));
      }
      completedSteps = progress.steps.length;
      explicitRead = true;
      messages[0] = { role: 'user', content: sequenceHistory(intent, progress, params.turn.resume?.initial ?? scene) };
    }
    for (let iteration = 1; iteration <= max; iteration++) {
      trace = sequenceTrace(params.log, iteration);
      throwIfAborted(signal);
      if (!controller.current() || sandbox?.active && !sandbox.current()) return stop(interrupted);
      const observed = !!last || explicitRead;
      const proof = controller.evidence();
      const complete = !!proof;
      // Offer one supplement after a reported omission and verified original receipt. Corrections, reads,
      // and resumes cannot add actions.
      const claimOnly = !supplement && (correctingClaim || reviewing && complete && (keys.length > 0 || !!params.turn.resume));
      const canSupplement = reviewing && !params.turn.resume && !correctingClaim && !requestedSupplement &&
        !!proof?.execution && proof.execution.summary.steps < MAX_SEQUENCE_STEPS && iteration + 2 <= max;
      const choices = supplement ? [sequenceToolAfter(completedSteps)] : dialogueTools({ access: controller.access, observed, complete,
        resolving, canRecap, execution: proof?.execution, canSupplement, completedSteps })
        .filter(tool => !claimOnly || tool.name === 'finish_task');
      const choose = sandbox && !sandbox.active && iteration === 1;
      const tools = sandbox?.active ? sandbox.tools(choices) : choose ? [...choices, startSandbox] : choices;
      const system = sandbox?.active ? sandbox.system(max - iteration + 1) : choose
        ? sequenceSystemPrompt(language, true) + '\n' + reviewGuidance(params.sequenceTrial.cas) : foregroundSystem;
      if (iteration === 1) params.log?.write('agent_setup', { system, tools, mode: sandbox?.active ? 'sandbox' : 'sequence' });
      onEvent?.(status('thinking', language));
      // Keep reasoning and unapproved answers out of the final stream. Preserve
      // provider replay fields for the next call.
      const context = sandbox?.active ? sandbox.context(messages) :
        choose ? messages.slice() : checkpoint ? compactMessages(messages, 1, checkpoint) : messages.slice();
      if (checkpoint || sandbox?.active) trace?.context(messages, context, sandbox?.active);
      if (pending && !resolving && observed && !params.turn.resume && !params.turn.reference) {
        // Restore the request only for confirmed continuations. A compressed resolve_turn receipt cannot
        // let old work leak into a new task.
        context[0] = { role: 'user', content: routeUserContent(controller.request(), transcript) };
      }
      // Initial retrieval is attached once for private exploration. Later lookups travel as tool results.
      const model = sandbox?.active && iteration > 1 ? { ...params, handbook: undefined } : params;
      // Discard the entire failed reply. Provider replay fields are valid only for
      // accepted assistant/tool pairs, never for a correction or partial group.
      const retry = (code: ProposalIssue, attempted: string[]) => {
        if (!sandbox?.active || iteration >= max || !sandbox.retryProposal(code, attempted, tools)) return false;
        trace?.decision('proposal', 'retry', { error: { code }, executed: 0 });
        return true;
      };
      let reply;
      try {
        reply = await abortable(requestModel(model,
          { phase: 'agent', iteration, recovery: sandbox?.active ? sandbox.recovery : stalled > 0 }, {
            system, tools, signal, messages: context,
          }), signal);
      } catch (error) {
        if (!(error instanceof ModelProposalError) || !sandbox?.active) throw error;
        throwIfAborted(signal);
        if (!controller.current() || !sandbox.current()) return stop(interrupted);
        if (!sandbox.charge(error.usage)) return sandbox.stop(calls, local.sequence.modelLimit);
        if (retry(error.issue, error.offeredCalls)) continue;
        return invalid(error.issue);
      }
      const { response, streamedText } = reply;
      throwIfAborted(signal);
      if (!controller.current() || sandbox?.active && !sandbox.current()) return stop(interrupted);
      if (sandbox && !sandbox.charge(response.usage) && (sandbox.active ||
          response.kind === 'tool_calls' && response.calls.some(call => call.name === 'start_sandbox'))) {
        return sandbox.stop(calls, local.sequence.modelLimit);
      }
      if (claimOnly && response.kind === 'final' && response.text.trim() &&
          corrections < Math.min(1, options?.verificationRetries ?? 1) && iteration < max) {
        // Retry a missing structured claim once with the same trusted evidence.
        // Discard unverified prose before the next call.
        corrections++;
        stalled++;
        correctingClaim = true;
        trace?.decision('retry_claim', 'retry', { reason: 'missing_finish_task', corrections, stalled });
        messages.push({ role: 'user', content: sequenceFeedback.missingClaim });
        continue;
      }
      if (response.kind !== 'tool_calls' || response.calls.length !== 1) {
        if (retry('expected_one_call', response.kind === 'tool_calls' ? response.calls.map(c => c.name) : [])) continue;
        return invalid('expected_one_call');
      }
      const [call] = response.calls;
      if (!call.id?.trim() || used.has(call.id)) {
        if (retry('invalid_call_id', [call.name])) continue;
        return invalid('invalid_call_id');
      }
      trace = sequenceTrace(params.log, iteration, call.id);
      if (!tools.some(tool => tool.name === call.name)) {
        if (retry('tool_not_available', [call.name])) continue;
        return invalid('tool_not_available');
      }
      used.add(call.id);
      calls++;
      messages.push({ role: 'assistant', content: streamedText, toolCalls: response.calls, replay: response.replay });
      const args = call.arguments;
      if (sandbox && (sandbox.active || call.name === 'start_sandbox')) {
        const result = await sandbox.handle(call, iteration, calls, messages);
        if (result) return result;
        continue;
      }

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
          return stop(notice('pendingCancelled'));
        }
        return stop(keys.length ? interrupted : notice('paused'));
      }
      if (call.name === 'ask_user') {
        const parsed = question.safeParse(args);
        if (!parsed.success || keys.length || params.turn.resume) return invalid();
        // Until the relation is known, update only the question to keep
        // unrelated text out of the next review.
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
          // A passive power-off read has no stack or tape. Empty claims
          // cannot establish a successful calculation.
          if (!parsed.success || parsed.data.values.length || parsed.data.prints) return invalid();
          return stop(notice('off'));
        }
        // Passive reads share the claim schema but have no steps or prints. Existing values cannot count as
        // results from this turn.
        const readOnly = reviewing && passive?.stack && !keys.length && !params.turn.resume
          ? { levels: passive.stack.levels, prints: 0, display: !!passive.frame?.display } : undefined;
        const evidence = readOnly ?? proof;
        const verdict = evidence && parsed.success ? verifySequenceTask(parsed.data, evidence, language) : undefined;
        trace?.decision('finish_task', verdict?.status ?? 'insufficient', {
          claim: parsed.data, source: readOnly ? 'passive' : 'sequence',
          reason: !parsed.success ? 'invalid_claim' : !evidence ? 'missing_evidence' : verdict?.reason,
          reasonText: verdict?.reasonText,
          completion: verdict?.review?.completion, evidence: evidence && { levels: evidence.levels, prints: evidence.prints },
        });
        if (verdict?.verified) {
          if (canSupplement && parsed.data && 'requestSupplement' in parsed.data && parsed.data.requestSupplement === true &&
              verdict.review?.completion === 'partial') {
            // Missing work grants no permission. Keep the verified portion so it can be explained after
            // refusal or an invalid proposal.
            supplement = verdict;
            requestedSupplement = true;
            trace?.decision('supplement', 'pending', { completedSteps });
            messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name,
              content: sequenceFeedback.supplement });
            continue;
          }
          if (keys.length || params.turn.resume) checkpoint?.setSequenceQuestion();
          return finish(readOnly ? 'readback' : verdict.status, verdict.answer, verdict);
        }
        if (++corrections > Math.min(1, options?.verificationRetries ?? 1) || iteration >= max) {
          if (verdict) return finish(verdict.status, verdict.answer, verdict);
          return !parsed.success ? invalid('invalid_claim') : stop(interrupted);
        }
        // A complete receipt or passive read allows answer correction only. An unmet authorized goal can
        // still use the remaining suffix.
        correctingClaim = !!evidence;
        // Only the model gets English feedback. Keep the localized verdict for the user and the trace.
        messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name,
          content: !parsed.success ? sequenceFeedback.incompleteClaim
            : verdict?.reasonText.en ?? sequenceFeedback.unverifiedGoals });
        stalled++;
        trace?.decision('retry_claim', 'retry', { reason: 'unverified_claim', corrections, stalled });
        continue;
      }
      if (call.name === 'read_recap') {
        if (!read.safeParse(args).success) return invalid();
        // Only the model chooses this recap. Return it directly without device
        // access, future input, or authorization.
        const { available, answer } = recap(checkpoint, language);
        await observeTool(params, { phase: 'agent', iteration }, { id: call.id, name: call.name, args: {} },
          async () => ({ available }));
        trace?.decision('finish', 'recap', { available, calls });
        return { ...localAnswer(answer), toolCallCount: calls };
      }
      if (deviceDisabled(options)) {
        return { ...finish('rejected', bothLanguages(t => t.disabled)),
          deviceBlocked: true };
      }
      if (call.name === 'read_calculator') {
        if (!read.safeParse(args).success) return invalid();
        const scene = await controller.readDisplay(trace);
        if (reviewing) passive = scene;
        if (reviewing && scene?.issue === 'shutdown') {
          // A passive read cannot press ON or report an unreadable stack as empty.
          // A later proposal needs separate review.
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
        trace?.decision('supplement', result.status, {
          error: result.status === 'completed' ? undefined : result.error, errorText: event.errorText,
        });
        if (result.status === 'rejected' && controller.current()) {
          // The supplement sent no keys. Return the verified partial
          // answer without erasing the earlier input.
          checkpoint?.setSequenceQuestion();
          return finish(supplement.status, supplement.answer, {
            reason: result.error.message, reasonText: event.errorText, review: supplement.review,
          });
        }
        supplement = undefined;
      }
      if (result.status === 'rejected') {
        if (result.error.wake === 'unknown') return finish('unknown', event.errorText ?? result.error.message);
        // A rejected sequence sent no task keys. Keep the previous stack and never
        // present a baseline as an execution result.
        // Preserve short-circuit order so blocked tasks consume no more corrections.
        const reason = controller.blocked() ? 'blocked' : ++stalled >= 2 ? 'stalled' : iteration === max ? 'budget' : undefined;
        trace?.decision('sequence_rejected', reason ? 'rejected' : 'retry', {
          reason: reason ?? 'retry_before_input', stalled, limit: 2, error: result.error, errorText: event.errorText,
        });
        if (reason) return stop(event.errorText ?? result.error.message);
        continue;
      }
      passive = undefined;
      last = result;
      if (last.status === 'unknown') return finish('unknown', event.errorText ?? last.error.message);
      if (last.status === 'interrupted') return finish('partial', event.errorText ?? last.error.message);
      // Display only confirmed device steps against the budget. Rejected
      // drafts and closing claims cost no steps.
      completedSteps += last.executed;
      if (controller.stagnant() && !controller.evidence()) {
        trace?.decision('progress', 'rejected', { reason: 'repeated_scene' });
        return stop(interrupted);
      }
      stalled = 0;
    }
    return stop(notice('responseLimit'));
  } catch (error) {
    if (signal?.aborted || isAbortError(error) || error instanceof RunStopped) {
      const code = error instanceof RunStopped ? error.reason : isTimeoutReason(signal?.reason) ? 'timeout' : 'cancelled';
      trace?.decision('finish', code, { error: { code }, calls, stalled, corrections });
      throw new RunStopped(local.stop[code], code, keys);
    }
    if (error instanceof ModelError) {
      trace?.decision('model', 'error', { error: { code: error.code } });
      return stop(bothLanguages((t, lang) =>
        error.localized(lang) + (reviewing && keys.length ? ' ' + t.sequence.afterInput : '')));
    }
    if (error instanceof Error && 'reason' in error && error.reason === 'budget') {
      trace?.decision('model', 'error', { error: { code: 'budget' } });
      return stop(notice('modelLimit'));
    }
    throw error;
  }
}
