import { isDeepStrictEqual } from 'node:util';
import { sleep, throwIfAborted } from '../abort.js';
import { parseDisplayHeader } from '../calculator-state.js';
import type { Language } from '../language.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { ContentPart } from '../providers/provider.js';
import { observeMCP } from '../sequence/device-trace.js';
import { paperDelta } from '../sequence/paper.js';
import { readSequenceSnapshot, type SequenceObservation } from '../sequence/readback.js';
import { observedScene, type SequenceTrace } from '../sequence/trace.js';
import { wakeOnce } from '../sequence/wake.js';
import { keyboard, operation, segments, type Input, type Keyboard, type Segment } from './input.js';
import { runWindows } from './windows.js';
import { assessEffects, matchesAfter, matchesBefore, type Effect } from './effects.js';
import type { ProposedAction, TaskBudget } from './budget.js';
import { dispatch, withLease } from './contacts.js';
import type { TaskHistory } from './history.js';

export type Observation = { data: Record<string, unknown>; image?: ContentPart };
interface Options {
  intent: string;
  language?: Language;
  signal: AbortSignal;
  budget: TaskBudget;
  history: TaskHistory;
  open: (signal: AbortSignal) => Promise<MCPToolHandle>;
}

function view(scene: SequenceObservation) {
  const { frame, stack, issue } = scene;
  const device = scene.device ?? scene.stamp;
  return {
    role: 'foreground', stack, display: frame?.display, issue,
    ...(scene.deviceStack && { deviceStack: { ...scene.deviceStack, visibility: 'unconfirmed' as const } }),
    kind: frame?.kind, visibleText: frame?.visibleText, softKeyStates: frame?.softKeyStates,
    mode: parseDisplayHeader(frame?.display?.text ?? ''),
    focus: frame?.focus, modifiers: device?.modifiers, inputRevision: device?.inputRevision,
    main: frame?.main === true, shutdown: issue === 'shutdown',
  };
}

function matchesGuard(segment: Segment, scene: SequenceObservation, device: Keyboard) {
  const guard = segment.expecting;
  if (!guard) return true;
  const { frame } = scene;
  const first = segment.gestures[0];
  const index = 'key' in first && device.legends?.find(k => k.key === first.key)?.liveLCDSlot;
  if (guard.label && (!index || frame?.display?.softkeys[index - 1] !== guard.label ||
      frame.softKeyStates && frame.softKeyStates[index - 1] !== 'labeled')) return false;
  if (guard.focus && !isDeepStrictEqual(guard.focus, frame?.focus)) return false;
  if (guard.modifiers !== undefined && scene.device?.modifiers !== guard.modifiers) return false;
  const kind = frame?.kind ?? (frame?.main ? 'mainStack' : view(scene).mode.mode === 'ALG' ? 'algebraic' : undefined);
  return !guard.kind || guard.kind === kind;
}

// Compare the exact physical observation again after each wait for consent.
// A re-entered identical value invalidates the input revision even if all pixels match.
function live(scene: SequenceObservation) {
  return !!scene.device?.ownerVerified && scene.device.inputRevision !== undefined &&
    (!!scene.frame || scene.issue === 'shutdown');
}

function sameState(a: SequenceObservation, b: SequenceObservation) {
  if (a.device?.stateStamp && b.device?.stateStamp && a.device.stateStamp !== b.device.stateStamp) return false;
  const version = (scene: SequenceObservation) => {
    const stamp = scene.device ?? scene.stamp;
    return [stamp?.sessionID, stamp?.inputRevision, stamp?.modifiers, scene.identities, scene.paper,
      scene.frame?.pixels, scene.frame?.kind, scene.frame?.focus, scene.frame?.main];
  };
  return isDeepStrictEqual(version(a), version(b));
}

export class Foreground {
  private device?: Keyboard;
  private client?: MCPToolHandle;
  private authorized = false;
  private latest?: SequenceObservation;
  private revision?: number;
  private session?: string;
  readonly keys: string[] = [];
  uncertain = false;
  declined = false;
  completed = 0;
  private lastEffect?: SequenceObservation;
  private unfinished = false;
  get verified() {
    return !!this.lastEffect && !!this.latest && this.latest.frame?.kind !== 'error' &&
      this.latest.frame?.kind !== 'unknown' && !this.unfinished && !this.uncertain &&
      !this.declined && sameState(this.lastEffect, this.latest);
  }
  lastRead?: ReturnType<typeof view>;
  private needsRead = false;
  private unresolved: boolean;

  returning() {
    this.needsRead = true;
    this.authorized = false;
  }

  constructor(private readonly options: Options) {
    this.unresolved = options.history.needsReconciliation;
    this.needsRead = this.unresolved;
  }

  private async connect(trace?: SequenceTrace) {
    this.client ??= await this.options.open(this.options.signal);
    const client = observeMCP(this.client, trace);
    this.device ??= keyboard.parse(await client.callTool('get_capabilities', {}, this.options.signal));
    return { client, device: this.device };
  }

  private observe(scene: SequenceObservation, sent?: string[], powerOnly = false) {
    const data = this.lastRead = view(scene);
    const paper = sent ? paperDelta(this.latest?.paper ?? null, scene.paper) : undefined;
    this.options.history.record({ type: sent ? 'input' : 'observation', ...data, keys: sent, paper,
      ...(powerOnly && { action: 'wake' }),
      inputSent: sent ? true : undefined });
    this.latest = scene;
    return { data: { ...data, paper }, image: scene.frame?.lcd };
  }

  async read(trace?: SequenceTrace): Promise<Observation> {
    const { client, device } = await this.connect(trace);
    const scene = await readSequenceSnapshot(client, { signal: this.options.signal, passive: true, trackVersion: true });
    const changed = !!this.latest && !sameState(this.latest, scene);
    if (changed) this.authorized = false;
    // A passive off status is sufficient to consider a separate wake request.
    // Only a locked snapshot can authorize the actual key.
    if (scene.issue === 'shutdown') this.needsRead = false;
    if (scene.stamp) {
      if (this.session && this.session !== scene.stamp.sessionID) this.uncertain = true;
      this.session ??= scene.stamp.sessionID;
      this.revision = scene.stamp.inputRevision;
      this.needsRead = false;
    }
    trace?.write('sequence_stage', 'passive_read', 'ok', { scene: observedScene(scene) });
    const reading = this.observe(scene);
    return { ...reading, data: { ...reading.data, changed, keyboard: device } };
  }

  // Unclassified gestures can execute stored programs or change persistent data.
  // They never inherit automatic approval from an ordinary stack task.
  private async approve(scope: string, highImpact: boolean, actions?: ProposedAction[]) {
    if (this.authorized && !highImpact) return true;
    const prompt = { kind: 'task' as const, intent: this.options.intent, scope };
    const ok = await this.options.budget.ask(highImpact
      ? { ...prompt, highImpact, actions: structuredClone(actions) }
      : { ...prompt, highImpact });
    if (!ok) this.declined = true;
    if (!highImpact) this.authorized = ok;
    return ok;
  }

  private async wake(before: SequenceObservation, client: MCPToolHandle, remaining: number,
      trace?: SequenceTrace): Promise<Observation> {
    const { budget, signal, language } = this.options;
    this.authorized = false;
    const scope = language === 'en' ? 'Wake the calculator once and inspect its current state.'
      : '仅唤醒计算器一次，并重新读取当前状态。';
    if (!await this.approve(scope, true)) return { data: { error: 'declined', inputSent: false } };
    await budget.check();
    const keys: string[] = [];
    let transition;
    try {
      transition = await wakeOnce({ before, client, current: () => !signal.aborted, keys, signal, trace,
        onDispatch: () => { this.uncertain = true; } });
    } finally {
      this.keys.push(...keys);
    }
    const { scene, status } = transition;
    this.uncertain = status === 'unknown';
    trace?.decision('power_transition', status, { accepted: keys.length, remaining });
    if (status === 'unknown') {
      return { data: { ...(scene && this.observe(scene).data), error: 'unconfirmed_wake', inputSent: null,
        wake: status, remaining, hint: 'Do not repeat input. Inspect the device and report the uncertainty.' } };
    }
    if (status === 'not_sent') {
      this.needsRead = true;
      return { data: { error: 'device_changed', inputSent: false, wake: status, remaining,
        hint: 'The wake was not dispatched. Read the device again before deciding what to do.' } };
    }
    this.revision = scene.device!.inputRevision;
    this.latest = before;
    const reading = this.observe(scene, keys, true);
    this.needsRead = !transition.preserved || !scene.frame;
    // The power transition is not a completed user step. Hand the fresh state
    // back to the model rather than replaying a proposal made while asleep.
    return { ...reading, data: { ...reading.data, wake: status, inputSent: true, taskInputSent: false,
      remaining, changed: !transition.preserved, foregroundReadRequired: this.needsRead,
      hint: 'Wake complete. Do not wake again. No other steps were executed. Plan from the new observation.' } };
  }

  private changed(scene: SequenceObservation): Observation {
    this.authorized = false;
    this.revision = scene.device?.inputRevision;
    const current = this.observe(scene);
    return { ...current, data: { ...current.data, error: 'device_changed', inputSent: false } };
  }

  async run(args: Record<string, unknown>, trace?: SequenceTrace): Promise<Observation> {
    this.unfinished = true;
    const parsed = operation.safeParse(args);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { data: { error: 'invalid_arguments', field: issue.path.join('.'), hint: issue.message, inputSent: false } };
    }
    if (this.uncertain || this.declined) return { data: { error: 'input_suspended', inputSent: false } };
    if (this.needsRead) return { data: { error: 'read_foreground_first', inputSent: false } };
    const { budget } = this.options;
    await budget.check();
    const { client, device } = await this.connect(trace);
    let steps: Segment[];
    try {
      steps = segments(parsed.data, device);
    } catch (error) {
      return { data: { error: 'invalid_input', hint: (error as Error).message, inputSent: false, keyboard: device } };
    }
    return runWindows(steps, device.previewContacts, async (window, offset) => {
      this.unfinished = true;
      if (offset) await budget.check();
      const proposed = parsed.data.steps.slice(offset, offset + window.length);
      return this.execute(client, device, window, { purpose: parsed.data.purpose, steps: proposed }, trace);
    });
  }

  private async execute(client: MCPToolHandle, device: Keyboard, steps: Segment[], input: Input,
      trace?: SequenceTrace): Promise<Observation> {
    const { budget, signal, language } = this.options;
    const before = await withLease(client, signal, tools =>
      readSequenceSnapshot(tools, { power: 'review', signal, intervalMs: 25 }));
    if (!live(before)) return { data: { error: before.issue ?? 'unavailable', inputSent: false } };
    const id = before.device!.sessionID;
    if (this.session && this.session !== id) {
      this.uncertain = true;
      return { data: { error: 'session_changed', inputSent: false } };
    }
    this.session = id;
    if (before.issue === 'shutdown') return this.wake(before, client, steps.length, trace);
    if ((this.latest && !sameState(this.latest, before)) ||
        this.revision !== undefined && before.device!.inputRevision !== this.revision) {
      this.authorized = false;
      this.revision = before.device!.inputRevision;
      return { data: { ...this.observe(before).data, error: 'manual_change', inputSent: false } };
    }
    this.revision = before.device!.inputRevision;
    const english = language === 'en';

    const { purpose, steps: proposed } = input;
    const warning = english ? 'Review these keys. They can change settings, overwrite or delete data, or print.'
      : '请核对本批输入。它可能修改设置、覆盖或删除数据，或产生打印输出。';
    const scope = (english ? 'Use the current stack and check effects on a temporary, local-only copy. '
      : '本次任务可使用当前堆栈，并在本机临时副本上核对操作效果。') + purpose;
    if (!await this.approve(scope, false)) return { data: { error: 'declined', inputSent: false } };
    const continuing = this.authorized && !!this.lastEffect && sameState(this.lastEffect, before);
    const started = performance.now();
    let effects: Effect[] = this.unresolved ? [] :
      await assessEffects(client, before, proposed, steps, signal, continuing);
    const highImpact = this.unresolved || effects.some(effect => effect.kind === 'review');
    trace?.decision('effect_review', highImpact ? 'manual' : 'task', {
      durationMs: Math.round(performance.now() - started), effects: effects.map(e => e.kind),
      reason: this.unresolved ? 'unresolved_input' : effects.find(e => e.kind === 'review')?.reason,
    });
    if (highImpact) {
      // A failed preview can also mean that the user edited the calculator
      // or it went to sleep. Do not ask for permission for an obsolete plan.
      const fresh = await withLease(client, signal, tools =>
        readSequenceSnapshot(tools, { sessionID: id, signal, power: 'review' }));
      if (fresh.issue === 'shutdown' && live(fresh)) return this.wake(fresh, client, steps.length, trace);
      if (!live(fresh) || !sameState(before, fresh)) return this.changed(fresh);
      effects = steps.map(() => ({ kind: 'review' }));
      const prior = english ? 'An earlier input may already have taken effect. Check the stack and paper before authorizing new keys.'
        : '上次输入可能已经生效。请先核对堆栈和纸带，确认本次操作不会重复执行。';
      const details = [this.unresolved ? prior : '', warning, purpose, before.frame?.display?.text].filter(Boolean).join('\n');
      const actions = proposed.map((proposal, i) => ({ proposal, gestures: steps[i].gestures }));
      if (!await this.approve(details, true, actions)) return { data: { error: 'declined', inputSent: false } };
    }
    await budget.check();
    throwIfAborted(signal);

    const outcome = await withLease(client, signal, async tools => {
      const scene = await readSequenceSnapshot(tools, { sessionID: id, signal, power: 'review', intervalMs: 25 });
      if (scene.issue === 'shutdown' && live(scene)) return { asleep: scene };
      if (!live(scene) || !sameState(before, scene)) return this.changed(scene);
      return this.sendBatch(tools, scene, steps, effects, device, trace);
    });
    // Permission can outlive the idle timer. Always release the input lease
    // before requesting a new power decision.
    if ('asleep' in outcome) return this.wake(outcome.asleep, client, steps.length, trace);
    return outcome;
  }

  // The lease spans input and readback only. Never wait for model or human
  // decisions inside this method.
  private async sendBatch(tools: MCPToolHandle, initial: SequenceObservation, steps: Segment[],
      effects: Effect[], device: Keyboard, trace?: SequenceTrace): Promise<Observation> {
    const { signal, budget } = this.options;
    const leaseStarted = performance.now();
    const id = initial.device!.sessionID;
    let scene = initial;
    this.latest = scene;
    const receipts: Record<string, unknown>[] = [];
    for (const [index, segment] of steps.entries()) {
      throwIfAborted(signal);
      const effect = effects[index];
      if (!matchesGuard(segment, scene, device) || segment.gestures.length > 256 ||
          !matchesBefore(effects[index], scene)) {
        return { data: { error: 'precondition_failed', step: index + 1, inputSent: !!index, receipts, ...view(scene) } };
      }
      const offset = this.keys.length;
      this.uncertain = true;
      const path = effect.kind === 'measured' ? effect.measurement.path : undefined;
      const submitted = await dispatch(tools, segment, id, this.keys, signal, path).catch(() => {
        throwIfAborted(signal);
        return undefined;
      });
      if (submitted?.count === 0) {
        this.uncertain = false;
        return { data: { error: 'no_input', step: index + 1, inputSent: !!index, receipts, ...view(scene) } };
      }
      if (!path) await sleep(80, signal);
      const after = await readSequenceSnapshot(tools, { signal, sessionID: id, timeoutMs: 10_000,
        intervalMs: path ? 25 : 100 });
      const sent = this.keys.slice(offset);
      const confirmed = !!submitted && live(after) && after.device?.inputRevision === scene.device!.inputRevision! + submitted.count &&
        (!submitted.writeID || after.device?.lastWriteID === submitted.writeID);
      trace?.write('device_step', 'verify', confirmed ? 'ok' : 'unknown', {
        step: index + 1, keys: sent, before: observedScene(scene), after: observedScene(after),
        printer: paperDelta(scene.paper, after.paper), inputSent: confirmed ? true : null,
      });
      if (!confirmed) {
        // A lost printer receipt must not prompt another print. Collect the
        // current evidence without granting permission to repeat the action.
        const latest = this.observe(after);
        return { data: { ...latest.data, error: 'unconfirmed_effect', inputSent: null, keys: sent,
          receipts, paper: paperDelta(scene.paper, after.paper), step: index + 1 }, image: latest.image };
      }
      this.uncertain = false;
      this.revision = after.device!.inputRevision;
      if (submitted.interrupted) {
        this.authorized = false;
        this.needsRead = true;
        const current = this.observe(after, sent);
        return { data: { ...current.data, error: 'batch_interrupted', inputSent: true, keys: sent,
          step: index + 1, receipts, remaining: steps.length - index, foregroundReadRequired: true,
          hint: 'Input stopped inside this step. Read the live state and plan only the outstanding work.' },
          image: current.image };
      }
      this.completed++;
      this.unresolved = false;
      this.lastEffect = after;
      const result = this.observe(after, sent);
      receipts.push({ step: index + 1, ...result.data });
      if (!matchesAfter(effects[index], scene, after)) {
        this.authorized = false;
        return { data: { ...result.data, inputSent: true, error: 'effect_changed', receipts,
          remaining: steps.length - index - 1, hint: 'Review actual effects. Never resend this prefix.' }, image: result.image };
      }
      scene = after;
      const remaining = steps.length - index - 1;
      // Yield between segments, before the next lease or budget review.
      // Releasing input is independent of the model's response time.
      if ((!scene.frame?.main && !path) || scene.device?.modifiers || !remaining || budget.pauseDue ||
          performance.now() - leaseStarted > 30_000) {
        this.unfinished = remaining > 0;
        return { data: { ...result.data, inputSent: true, receipts, remaining }, image: result.image };
      }
    }
    throw Error('Missing input receipt.');
  }
}
