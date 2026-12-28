import { isAbortError, throwIfAborted } from '../abort.js';
import type { AgentResult } from '../agent.js';
import type { ManualResult } from '../manual-tool.js';
import { localText } from '../language.js';
import { checkProvider, ModelError } from '../providers/models.js';
import type { ContentPart, ConversationMessage, MCPToolInfo, ModelUsage, ToolCall } from '../providers/provider.js';
import { observeTool } from '../run-steps.js';
import type { TrialParams } from '../sequence/controller.js';
import { pause, question } from '../sequence/dialogue.js';
import { measuredValues, type TaskStatus } from '../task-verification.js';
import { SandboxFailure } from './client.js';
import { checkpointTool, inputTools, history, readHistory, readSandbox, startSandbox, argumentHint } from './input.js';
import { sandboxContext, sandboxPrompt } from './prompt.js';
import { SandboxMemory } from './memory.js';
import { deviceAction, type SandboxAttempt, type SandboxSession } from './session.js';

type Step = { phase: 'agent'; iteration: number; toolCallId: string };
type Detail = Record<string, unknown>;
type Feedback = { progress: Detail & { error?: { code: string } }; content?: string | ContentPart[]; result?: AgentResult };

// Share the provider, conversation and loop budget with foreground planning. Once selected, this
// controller has no path to a foreground tool, confirmation callback or execution ledger.
export class SandboxController {
  private turn?: SandboxAttempt;
  private rejections = 0;
  private historyReads = new Map<number, number>();
  private memory = new SandboxMemory();
  private tokens = 0;
  recovery = false;
  active: boolean;

  constructor(private readonly params: TrialParams, private readonly session: SandboxSession) {
    this.active = !!params.sandboxOnly;
  }

  private get text() { return localText(this.params.language).sandbox; }
  private get attempt() { return this.turn?.attempt ?? 0; }
  system(remaining: number) {
    return sandboxPrompt(this.params.language, this.turn) +
      '\nRemaining model calls including this one: ' + remaining +
      '. Reserve the last reply for the answer. Avoid redundant lookups or experiments when the evidence is sufficient.';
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
    tools.push(readHistory);
    if (this.session.access === 'explore') {
      tools.push(checkpointTool);
      if (!this.turn.halted) tools.push(...inputTools);
    }
    if (!this.turn.halted) tools.push(readSandbox);
    return tools;
  }

  manual(call: ToolCall, iteration: number, result: ManualResult) {
    if (result.context) this.memory.manual(result.context);
    this.memory.record(result.error && { action: call.name, code: result.error.code });
    // A lookup before selection carries its tool pair into the sandbox
    // without creating a session, selecting a device or claiming a key.
    if (!this.active) return;
    this.recovery = !!result.error;
    const step: Step = { phase: 'agent', iteration, toolCallId: call.id };
    this.record(step, 'manual', result.error ? 'rejected' : 'ok', {
      query: result.query, references: result.context?.summary.blocks, issues: result.context?.summary.issues,
      error: result.error,
    });
  }

  answer(calls: number, text: string): AgentResult {
    // Prose closes the turn. Only a current native observation can supply an offer.
    const offer = this.turn?.delivery();
    if (offer) this.params.onSandboxSuccess?.(offer);
    return this.finish(this.turn?.deviceStatus ?? 'answered', text, calls, true);
  }

  private finish(state: TaskStatus, message: string, calls: number, answerDelivered = false): AgentResult {
    const turn = this.turn;
    const latest = turn?.latest;
    const top = latest?.stack?.levels[0];
    const evidence = {
      answerDelivered, status: state, verified: state === 'verified', readBack: !!latest?.receipt, mismatch: false,
      displayText: latest?.display?.text,
      values: latest?.algebraicValue !== undefined ? [latest.algebraicValue] :
        latest?.stack ? measuredValues(latest.stack.levels) : undefined,
      stack: top ? { objectType: top.type, text: top.value ?? undefined } : undefined,
      sandbox: { attempt: this.attempt, stack: null, ...latest, restores: turn?.restores ?? 0,
        restarts: turn?.restarts ?? 0, newPrinterBytes: latest?.receipt ? turn?.addedBytes : undefined },
    };
    const counters = turn && turn.attempt > 1 ? this.text.recovery(turn.restores, turn.restarts) : '';
    const answer = answerDelivered ? message : [this.text.label, turn?.recoveredClean && this.text.fresh, counters, message]
      .filter(Boolean).join('\n\n');
    this.params.onEvent?.({ type: 'evidence', ...structuredClone(evidence), reason: answerDelivered ? undefined : message });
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
    const step: Step = { phase: 'agent', iteration, toolCallId: call.id };
    let feedback!: Feedback;
    await observeTool(this.params, step, { id: call.id, name: call.name, args: {} }, async () => {
      feedback = await this.dispatch(call, step, calls);
      // UI progress carries no raw objects, private owner IDs, program text or replay fields.
      return structuredClone({ role: 'sandbox', attempt: this.attempt, ...feedback.progress });
    });
    if (feedback.content !== undefined) {
      const error = feedback.progress.error;
      this.memory.record(error && { action: call.name, code: error.code });
      messages.push({ role: 'tool_result', toolCallId: call.id, name: call.name, content: feedback.content });
    }
    return feedback.result;
  }

  private async dispatch(call: ToolCall, step: Step, calls: number): Promise<Feedback> {
    const { signal, language } = this.params;
    const action = deviceAction(call);
    const stage = action?.action ?? rejectedStage(call);
    const reject = (code: string, hint: string): Feedback => {
      this.recovery = true;
      const error = { code, inputSent: false };
      this.record(step, stage, 'rejected', { error });
      return { progress: { status: 'rejected', error }, content: JSON.stringify({ status: 'rejected', error, hint, inputSent: false }),
        result: ++this.rejections >= 3 ? this.stop(calls) : undefined };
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
    this.recovery = false;
    try {
      if (call.name === 'read_history' && this.turn) {
        const input = history.safeParse(call.arguments);
        if (!input.success) return reject('invalidArguments', readHistory.description!);
        const from = input.data.from ?? 1;
        const page = this.memory.history(from);
        const reads = (this.historyReads.get(from) ?? 0) + 1;
        this.historyReads.set(from, reads);
        const info = { from, count: page.entries.length, total: page.total };
        this.record(step, 'history', 'ok', info);
        return { progress: { status: 'ok', ...info }, content: JSON.stringify(page),
          result: reads >= 3 ? this.stop(calls, this.text.stalled) : undefined };
      }
      if (!action || this.turn?.halted && !['restore', 'restart'].includes(action.action)) {
        return reject('invalidArguments', argumentHint(call.name, call.arguments));
      }
      if (action.action === 'start') {
        checkProvider(this.params.provider, true);
        this.turn = this.session.begin();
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
      if (stage === 'start' && turn.scope && !turn.recoveredClean) this.memory.usePrevious(this.session.recall(turn.scope));
      this.historyReads.clear();
      const recovery = this.memory.observe(stage, action.operation, action.text, prior, frame);
      if (turn.scope && receipt) this.session.remember(turn.scope, this.memory.continuation());
      this.record(step, stage, state, { ...frame, recovery, operation: action.operation, text: action.text,
        ...(stage === 'start' && turn.recoveredClean && { reason: this.text.fresh }) });
      const precondition = outcome !== 'screenChanged' ? undefined : action.action === 'program'
        ? 'Program operation stopped before its next step. Requires an RPN mainStack for entry, ' +
          'a PRG editor for text or a compiled level-one program for edit or evaluation. Check modifiers and mode.'
        : 'The next segment did not run. Its expecting fields must match the display BEFORE its first key. ' +
          'Use the current screen or omit the guard for an unconditional physical key.';
      // A ROM fault can follow real key effects. A timeout cannot establish
      // that an unconfirmed suffix was never accepted.
      const inputSent = confirmed.length ? true : data.submitted || turn.halted ? null : false;
      const error = outcome === 'romError' ? { code: outcome, inputSent, message: display?.text }
        : turn.halted || outcome === 'screenChanged' ? { code: outcome, inputSent, message: precondition } : undefined;
      const value = { ...data, receipt, outcome, stop, confirmed, display, precondition, recovery,
        status: state, inputSent, error,
        newPrinterBytes: turn.addedBytes };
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
      const code = error instanceof SandboxFailure ? error.code : 'disconnected';
      if (error instanceof SandboxFailure && error.inputSent === false) {
        return reject(code, 'No input sent. Revise the proposal using the tool limits and current screen.');
      }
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
    case 'read_history': return 'history';
    case 'sandbox_checkpoint': return call.arguments.action === 'restore' ? 'restore'
      : call.arguments.action === 'restart' ? 'restart' : 'save';
    default: return 'finish';
  }
}
