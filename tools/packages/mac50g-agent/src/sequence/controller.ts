import { isDeepStrictEqual } from 'node:util';
import { abortable, throwIfAborted } from '../abort.js';
import type { AssistantParams } from '../assistant.js';
import { CalculatorSession } from '../calculator-session.js';
import { parseDisplayHeader } from '../calculator-state.js';
import { lockTtlMs } from '../limits.js';
import { checkProvider, ModelError } from '../providers/models.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { MCPToolInfo, ToolCall } from '../providers/provider.js';
import { sequenceGoals, type SequenceEvidence } from '../task-verification.js';
import { restoreSequence, type SequenceTurn } from '../resume.js';
import { sameSequenceScene } from './reconcile.js';
import { createToolExecutor, supportsSequence } from '../tool-executor.js';
import { sequenceStart } from '../events.js';
import { sceneFrom } from './execute.js';
import { draftSequence, draftSupplement, type SequenceProposal } from './review.js';
import type { SequenceReply } from './result.js';
import { sequenceDelivery } from './delivery.js';
import { observeExecution, observeMCP } from './device-trace.js';
import type { SequenceTrial } from './dialogue.js';
import { createSequenceLedger, type SequenceLedger } from './ledger.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import { describeScene, observeStage, sequenceTrace, type SequenceTrace } from './trace.js';
import { parseSequence, rejected } from './validation.js';
import { wakeForReview } from './wake.js';

export interface TrialParams extends AssistantParams {
  sequenceTrial: SequenceTrial;
  turn: SequenceTurn;
  handbook?: import('../handbook-content.js').HandbookContext;
}

// Derive every turn from one local grant. Mutating provider arguments
// cannot replace the approved target or device.
type ExecutionParams = Omit<TrialParams, 'provider'> & { provider: Pick<TrialParams['provider'], 'name' | 'model'> };

export function createTrialController(params: ExecutionParams, keys: string[]) {
  const { checkpoint, signal, options, intent, turn } = params;
  const trial = structuredClone(params.sequenceTrial);
  const { revision, ready, cas } = trial;
  const review = params.sequenceReview;
  const open = !!review && !turn.resume;
  let task = trial.task;
  let activeIntent = intent;
  let approved = trial.reviewedSteps;
  const prior = checkpoint?.sequenceQuestion();
  const original = task?.permit.intent;
  const bound = original === intent || (prior && original === prior.original + '\n' + intent);
  // Ordinary sessions expose proposals only. Manual and automatic approvals
  // cover only the reviewed task and exact steps.
  const access = open ? 'write' : trial.readOnly ? 'read' : task && bound ? 'write' : 'none';
  let initial: SequenceObservation | undefined;
  let ledger: SequenceLedger | undefined;
  let observed: SequenceObservation | undefined;
  let device: MCPToolHandle | undefined;
  let host: MCPToolInfo[] = [];
  let began = !!turn.resume;
  let unavailable = false;
  let supplementAttempted = false;
  let stagnant = false;
  const seen = new Set<string>();
  function stateOf(steps: import('./ledger.js').SequenceProgress['steps']) {
    const latest = steps.at(-1);
    const effects = steps.filter(step => step.print || step.generation !== undefined).length;
    return JSON.stringify([latest?.expected, latest?.entry, effects]);
  }
  const current = () => turn.current() && !!revision?.trim() && isDeepStrictEqual(trial, params.sequenceTrial) &&
    !signal?.aborted && (began || access !== 'write' || !checkpoint?.sequenceUsed(revision));
  const authority = () => task && current() && access === 'write'
    ? { revision, ready, cas, permit: task.permit } : undefined;

  async function connect(trace?: SequenceTrace) {
    if (device) return observeMCP(device, trace);
    throwIfAborted(signal);
    checkProvider(params.provider, true);
    const client = await observeStage(trace, 'connect', () => abortable(params.openCalculator(signal), signal));
    host = await observeStage(trace, 'list_tools', () => abortable(client.listTools(signal), signal),
      tools => ({ status: 'ok', tools: tools.map(t => t.name) }));
    device = client;
    return observeMCP(client, trace);
  }

  async function observe(trace = sequenceTrace(params.log)) {
    if (observed) {
      trace?.write('sequence_stage', 'baseline', 'cached');
      return observed;
    }
    if (unavailable || access === 'none' || !current() || !ready) {
      trace?.write('sequence_stage', 'baseline', 'rejected', { access, ready, unavailable });
      return;
    }
    try {
      const scene = await getBaseline(trace);
      if (open && scene?.issue === 'shutdown' && current()) {
        // Use the power-off summary only to review a new proposal. It cannot supply an LCD reading or
        // restore a previous task.
        initial = scene;
        return;
      }
      if (scene?.stack && scene.frame?.display && !scene.issue && current()) {
        if (turn.reference && !sameSequenceScene(turn.reference, scene)) {
          trace?.decision('reference_check', 'rejected', { error: { code: 'reference_changed' } });
          return;
        }
        const restored = turn.resume && restoreSequence(turn.resume, scene);
        if (turn.resume) trace?.decision('restore', restored ? 'ok' : 'rejected', {
          confirmedSteps: restored?.steps.length, uncertain: !!turn.resume.progress.uncertain,
          ...(!restored && { error: { code: 'restore_failed' } }),
        });
        if (turn.resume && !restored) return;
        initial = turn.resume?.initial ?? scene;
        if (access === 'write' && task) ledger = createSequenceLedger(initial, authority, restored);
        observed = scene;
        // Commit consumed allowances after reconciling a step. A resume after
        // truncation must only recheck that state.
        if (restored) {
          seen.add(stateOf(restored.steps));
          checkpoint?.saveSequence({ trial, initial, progress: restored, verified: false });
        }
        return observed;
      }
    } catch (error) {
      throwIfAborted(signal);
      if (error instanceof ModelError) throw error;
    }
    // After a failed lock, unlock, or stable read, never cache partial state or request another proposal.
    unavailable = true;
  }

  async function readDisplay(trace?: SequenceTrace) {
    if (!open) return observe(trace);
    // Passive reads skip the lock. Use this frame only for an answer. A later
    // proposal needs its own protected snapshot.
    const client = await connect(trace);
    const scene = await observeStage(trace, 'passive_read',
      () => readSequenceSnapshot(client, { signal, passive: true }), describeScene);
    if (current() && (scene.issue === 'shutdown' || scene.stack && !scene.issue)) return scene;
  }

  async function getBaseline(trace?: SequenceTrace) {
    const client = await connect(trace);
    if (access === 'read') {
      return observeStage(trace, 'passive_read', () => readSequenceSnapshot(client, { signal, passive: true }), describeScene);
    } else {
      // Lock briefly for the baseline and confirm release before calling the model. The executor locks and
      // compares again before writing.
      const session = new CalculatorSession(client);
      await observeStage(trace, 'baseline_lock', () => session.lock(lockTtlMs(options?.timeoutMs), signal));
      let released, scene;
      try {
        const sessionID = (turn.resume?.progress.snapshot ?? turn.reference)?.device?.sessionID;
        scene = await observeStage(trace, 'baseline_read', () => readSequenceSnapshot(session.tools, {
          signal, sessionID, power: open ? 'review' : undefined,
        }),
          snapshot => snapshot.issue || snapshot.device?.ownerVerified ? describeScene(snapshot)
            : { status: 'error', error: { code: 'owner_unverified' } });
      } finally {
        released = await observeStage(trace, 'baseline_unlock', () => session.release(),
          result => result?.unlocked ? { status: 'ok', ...result } : { status: 'unknown', error: { code: 'unlock_unknown' } });
      }
      if (released?.unlocked && scene.device?.ownerVerified && (scene.frame?.main || scene.issue === 'shutdown')) return scene;
    }
  }

  function track(client: MCPToolHandle, original: string): MCPToolHandle {
    if (!checkpoint) return client;
    const tracked = checkpoint.wrap(client);
    return {
      listTools: signal => client.listTools(signal),
      close: () => client.close(),
      callTool(name, args, signal) {
        // Preflight and relocking also read state. Preserve the old task and
        // pending question until the first write.
        if (name === 'press_keys') {
          throwIfAborted(signal);
          if (!current()) throw Error('The task expired');
          if (!began) {
            checkpoint.useSequence(revision);
            checkpoint.beginSequence(original);
            began = true;
          } else {
            // Withdraw prior progress before any write until this execution returns a trusted receipt.
            checkpoint.sequence.discard();
          }
        }
        return (began ? tracked : client).callTool(name, args, signal);
      },
    };
  }

  function evidence(): SequenceEvidence | undefined {
    if (!initial?.stack || initial.issue || !current()) return;
    if (access === 'read') return { levels: initial.stack.levels, prints: 0, display: !!initial.frame?.display };
    if (!task || !ledger) return;
    const progress = ledger.progress();
    // A supplement can restore the same stack shape. Even a matching prefix
    // cannot skip approved steps that have yet to run.
    if (approved && progress.steps.length !== approved.length) return;
    return sequenceGoals(task, initial, progress);
  }

  async function execute(call: ToolCall, iteration: number, supplement = false) {
    const trace = sequenceTrace(params.log, iteration, call.id);
    const event = sequenceStart(call.id, call.arguments);
    const input = parseSequence(call.arguments);
    let wake: 'sent' | 'unknown' | undefined;
    const meta = { phase: 'agent', iteration };
    const started = Date.now();
    params.onEvent?.(event);
    params.log?.write('tool_start', { ...meta, ...event });
    trace?.check('schema', input);
    const run = async () => {
      if ('result' in input) return input;
      const total = input.steps.length;
      if (!ledger) await observe(trace);
      if (supplement && (!open || !review || !approved || !task || !ledger || !evidence() ||
          supplementAttempted || unavailable)) {
        return rejected(total, null, 'no_authority', 'noSupplement');
      }
      if (open && review && (!task || supplement) && initial && !unavailable) {
        const scene = initial.issue === 'shutdown' ? { shutdown: true as const, depth: initial.identities.length }
          : sceneFrom(initial, { ready, cas });
        // Review may take time. Without a monotonic input count, a matching screen cannot rule out removal
        // and reentry of the same value.
        if (!scene || initial.device?.inputRevision === undefined) return rejected(total, null, 'invalid_baseline', 'unverifiedBaseline');
        const prefix = supplement ? ledger?.progress() : undefined;
        let proposal: SequenceProposal | SequenceReply;
        if (supplement) {
          supplementAttempted = true;
          if (!task || !approved || !prefix || 'shutdown' in scene) {
            return rejected(total, null, 'invalid_baseline', 'supplementPrefix');
          }
          proposal = draftSupplement(task, approved, input, scene, trace);
        } else {
          proposal = draftSequence(activeIntent, input, scene, [], trace);
        }
        // A detached calculation cannot borrow a prior foreground result or silently change angle units.
        if (review.sourceAngle && !('shutdown' in scene) && parseDisplayHeader(scene.header).angle !== review.sourceAngle) {
          return rejected(total, null, 'unsupported_state', 'handoffAngle');
        }
        const previous = !supplement && !review.sourceAngle ? checkpoint?.sequence.latest() : undefined;
        // Only copy or read new levels still in place from the same verified task. Review each turn without
        // inheriting print rights.
        if ('result' in proposal && previous?.verified && sameSequenceScene(previous.progress.snapshot, initial)) {
          const n = previous.trial.task?.goals.length ?? 0;
          const refs = initial.identities.slice(0, n).map((identity, i) => ({ level: i + 1, identity, access: 'read' as const }));
          if (refs.length) {
            trace?.decision('retry_draft', 'retry', { reason: 'verified_stack_reference', levels: refs.map(r => r.level) });
            proposal = draftSequence(activeIntent, input, scene, refs, trace);
          }
        }
        trace?.check('draft', proposal);
        if ('result' in proposal) return proposal;
        // Release the lock for review and pass a copy so the callback cannot
        // rewrite steps or expand authorization.
        const draft = proposal;
        const reply = await observeStage(trace, 'approval',
          () => abortable(review.confirm(structuredClone(draft), signal ?? new AbortController().signal), signal),
          approved => ({ status: approved === true ? 'ok' : 'rejected', approved: approved === true }),
          { operations: draft.operations, goals: draft.goals, prints: draft.prints, completedSteps: draft.completedSteps,
            generations: draft.generations, preservedDepth: draft.preservedDepth, wake: draft.wake });
        if (reply !== true || !current()) {
          if (reply === true) trace?.decision('approval', 'rejected', { error: { code: 'stale_authority' } });
          unavailable = true;
          return rejected(total, null, 'review_declined', supplement
            ? 'supplementDeclined' : 'reviewDeclined');
        }
        if (draft.wake) {
          // Spend the one-time power-on permission only here. A lost receipt or failed recheck blocks this
          // turn without a model retry.
          unavailable = true;
          if (began || initial.issue !== 'shutdown' || !device || !supportsSequence(host)) {
            return rejected(total, null, 'wake_unavailable', 'wakeUnavailable');
          }
          const awake = await wakeForReview({
            before: initial, client: track(device, activeIntent), keys, signal, trace, current,
          });
          if ('code' in awake && awake.code === 'wake_unknown') wake = 'unknown';
          else if (keys.length) wake = 'sent';
          if ('code' in awake) return rejected(total, null, awake.code, awake.diagnostic);
          if (review.sourceAngle && parseDisplayHeader(awake.frame?.display?.text ?? '').angle !== review.sourceAngle) {
            return rejected(total, null, 'unsupported_state', 'handoffAngle');
          }
          if (!current()) return rejected(total, null, 'stale_authority', 'expired');
          initial = observed = awake;
          unavailable = false;
        }
        // Approval covers cumulative effects. Continue from the verified
        // snapshot, sending only the newly approved suffix.
        approved = prefix ? [...prefix.steps.map(s => s.op), ...proposal.steps] : proposal.steps;
        task = proposal.task;
        ledger = createSequenceLedger(initial, authority, prefix);
      }
      if (approved && !isDeepStrictEqual(input.steps, approved.slice(ledger?.progress().steps.length ?? 0))) {
        return rejected(total, null, 'different_steps', 'differentSteps');
      }
      if (unavailable) return rejected(total, null, 'baseline_unavailable', 'unavailable');
      const sequence = ledger?.authorization();
      if (!sequence || !device || !task || evidence()) {
        return rejected(total, null, 'no_authority', 'noAuthority');
      }
      const executor = createToolExecutor(host, {
        sequence: observeExecution(sequence, trace), mcp: track(device, task.permit.intent),
        keys, signal, timeoutMs: options?.timeoutMs,
      });
      if (!executor.tools.length) return rejected(total, null, 'missing_tools', 'missingTools');
      return executor.execute({ ...call, arguments: input });
    };
    const delivery = sequenceDelivery(call.id, call.arguments, await run(), wake, params.language);
    // A mode mismatch after power-on must stop execution. The model cannot resubmit as if nothing was sent.
    if (wake && delivery.event.result.status === 'rejected') unavailable = true;
    params.log?.write('tool_result', { ...meta, ...delivery.event, durationMs: Date.now() - started });
    params.onEvent?.(delivery.event);
    // Record only confirmed action names in the checkpoint. Never mark failed or unexecuted steps complete.
    if (ledger && initial && turn.current() && (began || !checkpoint)) {
      const progress = ledger.progress();
      const latest = progress.steps.at(-1);
      if (latest && delivery.event.result.status === 'completed') {
        // Compare every segment endpoint by dependency to prevent stack cycles. Count prints and random
        // generation separately.
        const state = stateOf(progress.steps);
        stagnant = seen.has(state);
        seen.add(state);
      }
      if (delivery.event.result.status !== 'rejected') {
        if (delivery.event.result.status === 'interrupted' && delivery.event.result.error.inputSent === false &&
            ['timeout', 'cancelled'].includes(delivery.event.result.error.code)) progress.blocked = false;
        const record = approved ? { ...trial, task, reviewedSteps: approved } : trial;
        checkpoint?.saveSequence({ trial: record, initial, progress, verified: false });
      }
    }
    return delivery;
  }

  function joinPending() {
    if (!open || !prior || observed || task) return;
    activeIntent = prior.original + '\n' + intent;
  }

  return { current, get access() { return access; }, readDisplay, joinPending, execute, evidence, observe,
    request: () => task?.permit.intent ?? activeIntent, initial: () => observed, progress: () => ledger?.progress(),
    stagnant: () => stagnant, blocked: () => unavailable || ledger?.progress().blocked };
}
