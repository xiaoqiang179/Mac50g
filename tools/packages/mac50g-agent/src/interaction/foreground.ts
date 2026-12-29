import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { sleep, throwIfAborted } from '../abort.js';
import { CalculatorSession } from '../calculator-session.js';
import { parseDisplayHeader } from '../calculator-state.js';
import type { Language } from '../language.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { ContentPart } from '../providers/provider.js';
import { observeMCP } from '../sequence/device-trace.js';
import { paperDelta } from '../sequence/paper.js';
import { readSequenceSnapshot, type SequenceObservation } from '../sequence/readback.js';
import { checkReceipt } from '../sequence/receipt.js';
import { observedScene, type SequenceTrace } from '../sequence/trace.js';
import { wakeForReview } from '../sequence/wake.js';
import { keyboard, operation, segments, type Keyboard, type Segment } from './input.js';
import type { ProposedAction, TaskBudget } from './budget.js';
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
  const version = (scene: SequenceObservation) => {
    const stamp = scene.device ?? scene.stamp;
    return [stamp?.sessionID, stamp?.inputRevision, stamp?.modifiers, scene.identities, scene.paper,
      scene.frame?.pixels, scene.frame?.kind, scene.frame?.focus, scene.frame?.main];
  };
  return isDeepStrictEqual(version(a), version(b));
}

// Only ordinary data entry and unshifted mathematical operators on the stock
// RPN keyboard can inherit a task grant. Compare the actual contacts, never a
// model-provided classification or command name.
function ordinary(scene: SequenceObservation, step: Segment, keyboard: Keyboard) {
  if (!scene.frame?.main || !scene.stack || scene.device?.modifiers || !keyboard.legends) return false;
  const labels = step.gestures.map(g => {
    if ('chord' in g || 'ms' in g) return;
    const key = keyboard.legends?.find(k => k.key === g.key);
    if (!key?.liveLCDSlot) return key?.normal;
  });
  if (labels.some(value => !value)) return false;
  if (labels.length === 1 && /^\p{Sm}X?$/u.test(labels[0]!)) {
    return scene.stack.levels.every(level => level.value !== null && !/[\p{L}']/u.test(level.value));
  }
  return labels.at(-1) === 'ENTER' && /^\d+(?:\.\d*)?$/.test(labels.slice(0, -1).join(''));
}

async function withLease<T>(client: MCPToolHandle, signal: AbortSignal, work: (tools: MCPToolHandle) => Promise<T>) {
  const session = new CalculatorSession(client, { stopInputOnRelease: true });
  await session.lock(60_000, signal);
  try {
    return await work(session.tools);
  } finally {
    const release = await session.release();
    if (!release?.unlocked || !release.cancelled) throw Error('Foreground release was not confirmed.');
  }
}

type Gesture = Segment['gestures'][number];

async function gesture(tools: MCPToolHandle, action: Gesture, signal: AbortSignal, accepted: string[]) {
  const keys = 'chord' in action ? action.chord : [action.key];
  // The native cancel barrier releases any partial chord on errors and takeover.
  for (const down of [true, false]) {
    for (const key of down ? keys : [...keys].reverse()) {
      const receipt = await tools.callTool('hold_key', { key, down }, signal) as {
        accepted?: boolean; held?: boolean; key?: string; down?: boolean; changed?: boolean;
      };
      if (!receipt.accepted || !receipt.changed || receipt.down !== down || receipt.held !== down || receipt.key !== key) return false;
      if (down) accepted.push(key);
      if (keys.length > 1) await sleep(60, signal);
    }
    if (down) await sleep('ms' in action ? action.ms ?? 60 : 60, signal);
  }
  return true;
}

async function dispatch(tools: MCPToolHandle, segment: Segment, sessionID: string, accepted: string[], signal: AbortSignal) {
  const taps = segment.gestures.every(g => 'key' in g && !('ms' in g));
  if (!taps) {
    for (const item of segment.gestures) {
      if (!await gesture(tools, item, signal, accepted)) return;
      await sleep(120, signal);
    }
    return { count: segment.gestures.reduce((n, g) => n + ('chord' in g ? g.chord.length : 1), 0) };
  }
  const keys = segment.gestures.map(g => 'key' in g ? g.key : '');
  const writeID = randomUUID();
  const raw = await tools.callTool('press_keys', { keys, sessionID, writeID, holdMs: 60, intervalMs: 180 }, signal);
  const receipt = checkReceipt(raw, keys);
  accepted.push(...receipt.accepted);
  if (receipt.failure?.inputSent === false) return { count: 0 };
  if (receipt.failure) return;
  return { count: keys.length, writeID };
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

  private observe(scene: SequenceObservation, sent?: string[]) {
    const data = this.lastRead = view(scene);
    const paper = sent ? paperDelta(this.latest?.paper ?? null, scene.paper) : undefined;
    this.options.history.record({ type: sent ? 'input' : 'observation', ...data, keys: sent, paper,
      inputSent: sent ? true : undefined });
    this.latest = scene;
    return { data: { ...data, paper }, image: scene.frame?.lcd };
  }

  async read(trace?: SequenceTrace): Promise<Observation> {
    const { client, device } = await this.connect(trace);
    const scene = await readSequenceSnapshot(client, { signal: this.options.signal, passive: true, trackVersion: true });
    const changed = !!this.latest && !sameState(this.latest, scene);
    if (changed) this.authorized = false;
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

  async run(args: Record<string, unknown>, trace?: SequenceTrace): Promise<Observation> {
    this.unfinished = true;
    const parsed = operation.safeParse(args);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { data: { error: 'invalid_arguments', field: issue.path.join('.'), hint: issue.message, inputSent: false } };
    }
    if (this.uncertain || this.declined) return { data: { error: 'input_suspended', inputSent: false } };
    if (this.needsRead) return { data: { error: 'read_foreground_first', inputSent: false } };
    const { budget, signal, language } = this.options;
    await budget.check();
    const { client, device } = await this.connect(trace);
    let steps: Segment[];
    try {
      steps = segments(parsed.data, device);
    } catch (error) {
      return { data: { error: 'invalid_input', hint: (error as Error).message, inputSent: false, keyboard: device } };
    }
    const before = await withLease(client, signal, tools => readSequenceSnapshot(tools, { power: 'review', signal }));
    if (!live(before)) return { data: { error: before.issue ?? 'unavailable', inputSent: false } };
    const id = before.device!.sessionID;
    if (this.session && this.session !== id) {
      this.uncertain = true;
      return { data: { error: 'session_changed', inputSent: false } };
    }
    this.session = id;
    if ((this.latest && this.latest.issue !== 'shutdown' && !sameState(this.latest, before)) ||
        this.revision !== undefined && before.device!.inputRevision !== this.revision) {
      this.authorized = false;
      this.revision = before.device!.inputRevision;
      return { data: { ...this.observe(before).data, error: 'manual_change', inputSent: false } };
    }
    this.revision = before.device!.inputRevision;
    const english = language === 'en';
    if (before.issue === 'shutdown') {
      if (!await this.approve(english ? 'Wake the calculator and inspect its actual state.' : '唤醒计算器并读取当前状态。', true)) {
        return { data: { error: 'declined', inputSent: false } };
      }
      const keys: string[] = [];
      const awake = await wakeForReview({ before, client, current: () => !signal.aborted, keys, signal, trace });
      this.keys.push(...keys);
      if ('code' in awake) {
        this.uncertain = true;
        return { data: { error: awake.code, inputSent: null } };
      }
      this.revision = awake.device!.inputRevision;
      return this.observe(awake, ['on']);
    }

    const { purpose, steps: proposed } = parsed.data;
    const highImpact = this.unresolved || steps.some(step => !ordinary(before, step, device));
    const warning = english ? 'Review these keys. They can change settings, overwrite or delete data, or print.'
      : '请核对本批输入。它可能修改设置、覆盖或删除数据，或产生打印输出。';
    const scope = (english ? 'Use the current stack for this task. ' : '本次任务可使用当前堆栈。') + purpose;
    const prior = english ? 'An earlier input may already have taken effect. Check the stack and paper before authorizing new keys.'
      : '上次输入可能已经生效。请先核对堆栈和纸带，确认本次操作不会重复执行。';
    const details = [this.unresolved ? prior : '', warning, purpose, before.frame?.display?.text].filter(Boolean).join('\n');
    const actions = proposed.map((proposal, i) => ({ proposal, gestures: steps[i].gestures }));
    if (!await this.approve(scope, false) || highImpact && !await this.approve(details, true, actions)) {
      return { data: { error: 'declined', inputSent: false } };
    }
    await budget.check();
    throwIfAborted(signal);

    return withLease(client, signal, async tools => {
      const leaseStarted = performance.now();
      let scene = await readSequenceSnapshot(tools, { sessionID: id, signal, power: 'review' });
      if (!live(scene) || !sameState(before, scene)) {
        this.authorized = false;
        this.revision = scene.device?.inputRevision;
        return { data: { error: 'device_changed', inputSent: false, ...this.observe(scene).data } };
      }
      this.latest = scene;
      const receipts: Record<string, unknown>[] = [];
      for (const [index, segment] of steps.entries()) {
        throwIfAborted(signal);
        if (!matchesGuard(segment, scene, device) || segment.gestures.length > 256 ||
            !highImpact && !ordinary(scene, segment, device)) {
          return { data: { error: 'precondition_failed', step: index + 1, inputSent: !!index, receipts, ...view(scene) } };
        }
        const offset = this.keys.length;
        this.uncertain = true;
        const submitted = await dispatch(tools, segment, id, this.keys, signal).catch(() => {
          throwIfAborted(signal);
          return undefined;
        });
        if (submitted?.count === 0) {
          this.uncertain = false;
          return { data: { error: 'no_input', step: index + 1, inputSent: !!index, receipts, ...view(scene) } };
        }
        await sleep(80, signal);
        const after = await readSequenceSnapshot(tools, { signal, sessionID: id, timeoutMs: 10_000 });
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
        this.completed++;
        this.unresolved = false;
        this.lastEffect = after;
        const result = this.observe(after, sent);
        receipts.push({ step: index + 1, ...result.data });
        scene = after;
        const remaining = steps.length - index - 1;
        // Yield between segments, before the next lease or budget review.
        // Releasing input is independent of the model's response time.
        if (!scene.frame?.main || scene.device?.modifiers || !remaining || budget.pauseDue ||
            performance.now() - leaseStarted > 30_000) {
          this.unfinished = remaining > 0;
          return { data: { ...result.data, inputSent: true, receipts, remaining }, image: result.image };
        }
      }
      throw Error('Missing input receipt.');
    });
  }
}
