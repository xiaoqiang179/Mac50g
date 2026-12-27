import { abortable, isAbortError, throwIfAborted } from '../abort.js';
import type { AgentResult } from '../agent.js';
import { traceHandbook } from '../handbook-trace.js';
import { localText, status } from '../language.js';
import { checkProvider, ModelError } from '../providers/models.js';
import type { ContentPart, ConversationMessage, MCPToolInfo, ModelUsage, ToolCall } from '../providers/provider.js';
import { observeTool } from '../run-steps.js';
import type { TrialParams } from '../sequence/controller.js';
import { pause, question } from '../sequence/dialogue.js';
import type { TaskReview, TaskStatus } from '../task-verification.js';
import { SandboxFailure } from './client.js';
import { checkpointTool, finishTool, inputTools, manual, opening, readSandbox, searchManual, startSandbox } from './input.js';
import { sandboxContext, sandboxPrompt } from './prompt.js';
import { SandboxMemory } from './memory.js';
import { correctable, deviceAction, type SandboxAttempt, type SandboxSession } from './session.js';
import { reviewSandbox } from './verification.js';

type Step = { phase: 'agent'; iteration: number; toolCallId: string };
type Detail = Record<string, unknown>;
type Feedback = { progress: Detail; content?: string | ContentPart[]; result?: AgentResult };

const proposalHints = {
  expected_one_call: 'Your previous reply did not choose exactly one tool.',
  invalid_call_id: 'The tool call identifier was empty or already used. Use a fresh identifier.',
  tool_not_available: 'The requested tool is unavailable in the current state.',
  invalid_tool_arguments: 'Tool arguments must be one complete JSON object matching its schema.',
};
export type ProposalIssue = keyof typeof proposalHints;

// Share the provider, conversation and loop budget with foreground planning. Once selected, this
// controller has no path to a foreground tool, confirmation callback or execution ledger.
export class SandboxController {
  private turn?: SandboxAttempt;
  private correcting = false;
  private rejections = 0;
  private consecutiveRetries = 0;
  private proposalRetries = 0;
  private proposalHint?: string;
  private searches = new Map<string, number>();
  private manualExhausted = false;
  private memory = new SandboxMemory();
  private tokens = 0;
  recovery = false;
  active: boolean;

  constructor(private readonly params: TrialParams, private readonly session: SandboxSession) {
    this.active = !!params.sandboxOnly;
    if (params.handbook) this.memory.manual(params.handbook);
  }

  private get text() { return localText(this.params.language).sandbox; }
  private get attempt() { return this.turn?.attempt ?? 1; }
  system(remaining: number) {
    const prompt = sandboxPrompt(this.params.language, this.turn) +
      '\nRemaining model calls including this one: ' + remaining +
      '. Reserve the last reply for the answer. Avoid redundant lookups or experiments when the evidence is sufficient.';
    return this.proposalHint ? prompt + '\n' + this.proposalHint : prompt;
  }

  retryProposal(issue: ProposalIssue, attempted: string[], tools: MCPToolInfo[]) {
    // A malformed or parallel finish is still a closing proposal. Do not reopen input.
    if (this.turn && attempted.includes(finishTool.name)) {
      if (this.correcting || (this.params.options?.verificationRetries ?? 1) <= 0) return false;
      this.correcting = true;
    }
    // Allow a later mistake after progress, but never let alternating errors and
    // valid calls use the whole task as a protocol repair loop.
    if (++this.consecutiveRetries > 2 || ++this.proposalRetries > 6) return false;
    this.recovery = true;
    const offered = this.correcting ? [finishTool] : tools;
    this.proposalHint = proposalHints[issue] + ' None ran. Keep previous confirmed effects. ' +
      'Choose exactly one current tool, including for manual searches. Wait for its result. ' +
      'Available tools are ' + offered.map(t => t.name).join(', ') + '.';
    return true;
  }
  current() { return this.params.turn.current() && (!this.turn || this.turn.current()); }
  context(messages: ConversationMessage[]) { return sandboxContext(messages, this.memory, this.turn?.latest); }

  charge(usage?: ModelUsage) {
    // Providers without counts are still bounded by the call, context, response and time limits.
    this.tokens += (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
    return this.tokens <= 500_000;
  }

  tools(dialogue: MCPToolInfo[]) {
    const tools = dialogue.filter(t => t.name === 'ask_user' || t.name === 'pause_request');
    if (!this.turn) return [...tools, startSandbox];
    if (this.correcting) return [finishTool];
    if (this.params.sandboxLookup && !this.manualExhausted) tools.push(searchManual);
    if (this.session.access === 'explore') {
      tools.push(checkpointTool);
      if (!this.turn.halted) tools.push(...inputTools);
    }
    if (!this.turn.halted) tools.push(readSandbox, finishTool);
    return tools;
  }

  private finish(state: TaskStatus, message: string, calls: number, review?: TaskReview): AgentResult {
    const latest = this.turn?.latest;
    const top = latest?.stack?.levels[0];
    const evidence = {
      ...review, status: state, verified: state === 'verified', readBack: !!latest?.receipt, mismatch: false,
      displayText: latest?.display?.text,
      stack: top ? { objectType: top.type, text: top.value ?? undefined } : undefined,
      sandbox: latest ?? { attempt: this.attempt, stack: null },
    };
    const counters = this.turn && this.turn.attempt > 1 ? this.text.recovery(this.turn.restores, this.turn.restarts) : '';
    const answer = [this.text.label, this.turn?.recoveredClean && this.text.fresh, counters, message]
      .filter(Boolean).join('\n\n');
    this.params.onEvent?.({ type: 'evidence', ...structuredClone(evidence), reason: message });
    return { ...evidence, answer, keys: [], toolCallCount: calls };
  }

  stop(calls: number, message = this.text.invalid) {
    return this.finish(this.turn?.latest?.receipt ? 'partial' : 'rejected', message, calls);
  }

  private record(step: Step, stage: string, status: string, fields: Detail = {}) {
    const { log } = this.params;
    if (!log?.trace) return;
    const { sequence: deviceSequence, ...source } = this.turn?.scope ?? {};
    try {
      log.write('sandbox_step', structuredClone({ ...step, stage, status, role: 'sandbox',
        conversation: this.session.conversation, task: this.turn?.task, ...source,
        deviceSequence, attempt: this.attempt, ...fields }));
    } catch { /* A failed preview must not change the execution result. */ }
  }

  async handle(call: ToolCall, iteration: number, calls: number, messages: ConversationMessage[]) {
    this.active = true;
    this.proposalHint = undefined;
    this.consecutiveRetries = 0;
    const step: Step = { phase: 'agent', iteration, toolCallId: call.id };
    let feedback!: Feedback;
    await observeTool(this.params, step, { id: call.id, name: call.name, args: {} }, async () => {
      feedback = await this.dispatch(call, step, calls);
      // UI progress carries no raw objects, private owner IDs, program text or replay fields.
      return structuredClone({ role: 'sandbox', attempt: this.attempt, ...feedback.progress });
    });
    if (feedback.content !== undefined) {
      this.memory.record();
      messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name, content: feedback.content });
    }
    return feedback.result;
  }

  private async dispatch(call: ToolCall, step: Step, calls: number): Promise<Feedback> {
    const { signal, sandboxLookup, language } = this.params;
    const action = deviceAction(call);
    const stage = action?.action ?? rejectedStage(call);
    const reject = (code: string, hint: string, stop?: string): Feedback => {
      this.recovery = true;
      const error = { code };
      this.record(step, stage, 'rejected', { error });
      // An answer-only correction has its own limit. Failed searches and
      // device proposals cannot consume it or reopen input after a finish.
      const exhausted = call.name !== finishTool.name && ++this.rejections >= 3;
      return { progress: { status: 'rejected' }, content: JSON.stringify({ error, hint }),
        result: stop || exhausted ? this.stop(calls, stop) : undefined };
    };
    if (call.name === 'ask_user' || call.name === 'pause_request') {
      const ask = call.name === 'ask_user' && question.safeParse(call.arguments).data;
      const paused = call.name === 'pause_request' && pause.safeParse(call.arguments).data;
      const reason = ask ? ask.question : paused ? paused.reason === 'mixed' ? this.text.mixed :
        paused.reason === 'cancel' ? localText(language).cancelled : this.text.unsupported : this.text.invalid;
      this.record(step, 'finish', 'partial', { reason });
      return { progress: { status: 'partial' }, result: ask ? this.finish('awaiting_confirmation', reason, calls)
        : this.stop(calls, reason) };
    }
    if (call.name === 'finish_sandbox') {
      const answer = this.turn && reviewSandbox(this.turn, call.arguments);
      if (!answer) {
        const retry = !this.correcting && (this.params.options?.verificationRetries ?? 1) > 0;
        this.correcting = true;
        // A screen receipt cannot fill a numeric slot. Keep correction read-only.
        const latest = this.turn?.latest;
        const slots = latest && !latest.algebraicValue && !latest.stack?.levels[0]?.value
          ? 'There are no measured values. Use [] and remove all {{fN}} placeholders from answer and findings. '
          : 'Use only bound placeholders like {{f1}} for the first value. Include the letter f. ';
        return reject('invalidClaim', 'Correct only the claim. Use the latest receipt, exact top values, restores, ' +
          'restarts, new printer bytes and valid receipt IDs of this attempt for every met check. ' + slots +
          'Mark any unsupported goal missing or uncertain.',
        retry ? undefined : this.text.claim);
      }
      const { status, checks, completion } = answer;
      if (status === 'verified' && this.params.onSandboxSuccess && this.current()) {
        const offer = this.turn!.delivery(answer.values);
        if (offer) this.params.onSandboxSuccess(offer);
      }
      const state = status === 'readback' ? 'ok' : status;
      this.record(step, 'finish', state, { receipt: this.turn!.latest?.receipt, checks, completion,
        restores: this.turn!.restores, restarts: this.turn!.restarts });
      return { progress: { status: state }, result: this.finish(status, answer.answer, calls, { checks, completion }) };
    }

    this.recovery = false;
    try {
      if (stage === 'manual' && sandboxLookup) {
        const request = manual.safeParse(call.arguments).data;
        if (!request) return reject('invalidLookup', searchManual.description!);
        const query = 'query' in request && request.query ? request.query : JSON.stringify(request);
        this.params.onEvent?.(status('manual', language));
        const context = await abortable(sandboxLookup(request), signal);
        throwIfAborted(signal);
        if (!this.current()) throw new SandboxFailure('wrongSession');
        if (context.parts.some(p => p.type === 'image')) checkProvider(this.params.provider, true);
        const { references, summary: { issues } } = context;
        traceHandbook(this.params.log, context, query, step);
        this.record(step, stage, 'ok', { query, references, issues });
        this.memory.manual(context);
        const signature = JSON.stringify([request, references, issues]);
        const count = (this.searches.get(signature) ?? 0) + 1;
        this.searches.set(signature, count);
        // Rephrasing the same query cannot replenish the task allowance. Keep the private
        // calculator available for recovery and a partial answer when no whole passage fits.
        this.manualExhausted = !references.length && issues.includes('text_budget');
        const notice = this.manualExhausted ? 'This task has no remaining manual context. Use earlier sources or report the gap.'
          : undefined;
        const content: ContentPart[] = [{ type: 'text', text: JSON.stringify({ references, issues, notice }) + '\n' }, ...context.parts];
        return { progress: { status: 'ok', references }, content,
          result: count >= 3 ? this.stop(calls, this.text.stalled) : undefined };
      }
      if (!action || this.turn?.halted && !['restore', 'restart'].includes(action.action)) {
        return reject('invalidArguments', call.name === 'sandbox_checkpoint'
          ? checkpointTool.description!
          : 'No input sent. Check the tool schema and current screen. A stopped ROM requires recovery.');
      }
      if (action.action === 'start') {
        checkProvider(this.params.provider, true);
        this.turn = this.session.begin(opening.parse(call.arguments).program);
      }
      const turn = this.turn;
      if (!turn || !this.current()) throw new SandboxFailure('wrongSession');
      const prior = turn.latest;
      const frame = await turn.perform(action, signal);
      throwIfAborted(signal);
      if (!this.current()) throw new SandboxFailure('wrongSession');
      this.rejections = 0;
      const { outcome, stop, confirmed, receipt, display, image, edges, ...data } = frame;
      const state = turn.halted ? 'interrupted' : outcome === 'romError' ? 'error' : 'ok';
      this.recovery = outcome !== 'completed';
      const recovery = this.memory.observe(stage, action.operation, action.text, prior, frame);
      const programEvidence = turn.program.status;
      this.record(step, stage, state, { ...frame, recovery, programEvidence, operation: action.operation, text: action.text,
        ...(stage === 'start' && turn.recoveredClean && { reason: this.text.fresh }) });
      const precondition = outcome !== 'screenChanged' ? undefined : action.action === 'program'
        ? 'Program operation stopped before its next step. Requires an RPN mainStack for entry, ' +
          'a PRG editor for text or a compiled level-one program for edit or evaluation. Check modifiers and mode.'
        : 'The next segment did not run. Its expecting fields must match the display BEFORE its first key. ' +
          'Use the current screen or omit the guard for an unconditional physical key.';
      const value = { ...data, receipt, outcome, stop, confirmed, display, precondition, recovery,
        programEvidence, newPrinterBytes: turn.addedBytes };
      const content: ContentPart[] = [{ type: 'text', text: JSON.stringify(value) }];
      if (image) content.push(image);
      const exhausted = stop === 'input' || frame.usage.keys >= 1024 ||
        frame.usage.instructions >= 64_000_000 || frame.usage.paperBytes >= 65_536;
      const reason = turn.stalled ? this.text.stalled : exhausted && turn.halted ? this.text.budget : undefined;
      return { progress: { status: state, outcome, confirmed, receipt, display: display && { kind: display.kind } },
        content, result: reason ? this.stop(calls, reason) : undefined };
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        this.record(step, stage, 'interrupted', { error: { code: 'cancelled' }, outcome: 'stopped' });
        throw error;
      }
      if (error instanceof ModelError) throw error;
      if (stage === 'manual' && error instanceof TypeError) return reject('invalidReference', searchManual.description!);
      const code = error instanceof SandboxFailure ? error.code : 'disconnected';
      if (correctable.has(code)) return reject(code, 'No input sent. Revise the proposal using the tool limits and current screen.');
      this.record(step, stage, 'error', { outcome: 'stopped', error: { code } });
      return { progress: { status: 'error' }, result: this.stop(calls, this.turn?.scope ? this.text.lost : this.text.unavailable) };
    }
  }
}

// Rejected proposals have no device action. Preserve the attempted tool in the timeline.
function rejectedStage(call: ToolCall) {
  switch (call.name) {
    case 'start_sandbox': return 'start';
    case 'read_sandbox': return 'observe';
    case 'sandbox_keys': return 'run';
    case 'sandbox_program': return 'program';
    case 'search_manual': return 'manual';
    case 'sandbox_checkpoint': return call.arguments.action === 'restore' ? 'restore'
      : call.arguments.action === 'restart' ? 'restart' : 'save';
    default: return 'finish';
  }
}
