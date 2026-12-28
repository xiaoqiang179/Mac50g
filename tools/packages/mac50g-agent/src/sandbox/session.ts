import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { abortable, throwIfAborted } from '../abort.js';
import type { PaperSnapshot } from '../sequence/paper.js';
import { confirmedUnsent, SandboxFailure, type SandboxConnection } from './client.js';
import type { ApplicationCandidate, SandboxApplication } from './application.js';
import { evidenceFor, retainAlgebraicValue, verifyFrame, type NativeFrame, type SandboxEvidence, type Scope } from './receipt.js';
import { checkpoint, empty, keyBatch, program } from './input.js';
import type { SandboxContinuation } from './memory.js';
import type { ToolCall } from '../providers/provider.js';

export type ExplorationStart = { source: 'clean' | 'continue' } | { source: 'copy'; controlTaskID: string };

// One private instance per trusted local conversation. The copy approval
// belongs to the native control task and can never be supplied by a tool.
export class SandboxSession {
  private last?: Scope;
  private previous?: { scope: Scope; facts: SandboxContinuation };

  // Only a fresh native observation can establish continuity. Even in the
  // same conversation a replaced or restarted ROM must not inherit facts.
  recall(scope: Scope) {
    const prior = this.previous;
    if (prior && this.current(scope.task) && prior.scope.task < scope.task &&
        prior.scope.instance === scope.instance && prior.scope.session === scope.session &&
        prior.scope.revision === scope.revision) return prior.facts;
  }

  remember(scope: Scope, facts: SandboxContinuation) {
    if (this.current(scope.task) && isDeepStrictEqual(this.last, scope)) this.previous = { scope, facts };
  }
  private task = 0;
  private owner?: { conversation: string; task: number };
  private uncertain?: { conversation: string; task: number };
  private checkpoints = new Map<string, string>();
  private serial = 0;
  private retired = false;
  private busy = false;

  constructor(private readonly connection: SandboxConnection,
    readonly conversation: string = randomUUID(), readonly access: 'explore' | 'inspect' = 'explore') {}

  begin() {
    if (this.retired || this.busy) throw new SandboxFailure('disconnected', false);
    const task = ++this.task;
    return new SandboxAttempt(this, task);
  }

  explore(start: ExplorationStart, sameTask?: number) {
    if (this.retired || this.busy) throw new SandboxFailure('disconnected', false);
    if (sameTask !== undefined && !this.current(sameTask)) throw new SandboxFailure('wrongSession', false);
    if (start.source === 'continue' && (!this.owner || !this.last || this.uncertain)) {
      throw new SandboxFailure('wrongSession', false);
    }
    if (start.source === 'copy' && this.access !== 'explore') throw new SandboxFailure('accessDenied', false);
    // Returning to the foreground cannot reset a private calculator's native budget.
    return new SandboxAttempt(this, sameTask ?? ++this.task, start);
  }

  current(task: number) { return !this.retired && task === this.task; }
  saved() { return Array.from(this.checkpoints.keys()); }

  owns(source: Scope) {
    return this.current(source.task) && this.access === 'explore' && !this.uncertain &&
      this.owner?.task === source.task && isDeepStrictEqual(this.last, source);
  }

  // The host may only verify or relinquish the exact receipt it already holds.
  // No file name, device handle or model-supplied arguments cross this boundary.
  async handoff(source: Scope, action: 'verify' | 'document', signal?: AbortSignal) {
    throwIfAborted(signal);
    if (this.busy || !this.owns(source)) throw new SandboxFailure('wrongSession');
    const { conversation, task, instance, session, revision, sequence } = source;
    this.busy = true;
    try {
      const result = await abortable(this.connection.call({
        conversation, task, instance, session, revision, sequence, action,
      }, signal), signal);
      throwIfAborted(signal);
      if (!this.owns(source)) throw new SandboxFailure('wrongSession');
      if (action === 'verify') {
        if (!isDeepStrictEqual(result, { ready: true })) throw new SandboxFailure('invalidFrame');
        return true;
      }
      if (isDeepStrictEqual(result, { opened: false, retired: false })) return false;
      const opened = isDeepStrictEqual(result, { opened: true, retired: true });
      if (!opened && !isDeepStrictEqual(result, { opened: false, retired: true })) throw new SandboxFailure('invalidFrame');
      this.owner = undefined;
      this.checkpoints.clear();
      return opened;
    } catch (error) {
      // Lost acknowledgments must never trigger an automatic second save or reuse a frozen machine.
      if (action === 'document') {
        this.uncertain = { conversation, task };
        this.checkpoints.clear();
      }
      throw error;
    } finally {
      this.busy = false;
    }
  }

  async close() {
    if (this.retired) return;
    this.retired = true;
    this.previous = undefined;
    await this.release();
  }

  private async release() {
    const candidate = this.uncertain ?? this.owner;
    if (!candidate) return;
    const close = (owner: typeof candidate) =>
      this.connection.call({ ...owner, action: 'close' }, AbortSignal.timeout(2_000));
    try {
      await close(candidate);
    } catch (error) {
      // An interrupted start may have stopped before the helper adopted the next task.
      // Retry cleanup of the confirmed owner only if the attempted close had no effect.
      if (!confirmedUnsent(error) || !this.owner || this.owner.task === candidate.task) throw error;
      await close(this.owner);
    }
    this.owner = undefined;
    this.uncertain = undefined;
    this.checkpoints.clear();
  }

  async invoke(task: number, input: DeviceAction, signal?: AbortSignal, start?: ExplorationStart) {
    throwIfAborted(signal);
    const { action } = input;
    const inspecting = start && action === 'observe';
    if (this.busy || !this.current(task) || (action !== 'start' && (this.owner?.task !== task || this.uncertain && !inspecting)) ||
        (this.access !== 'explore' && action !== 'start' && action !== 'observe')) throw new SandboxFailure('accessDenied', false);
    const owner = { conversation: this.conversation, task };
    const copy = action === 'start' && start?.source === 'copy';
    const request = { ...input, ...owner, ...(copy && { copy: true, controlTaskID: start.controlTaskID }) };
    const saved = this.saved();
    if (action === 'restore') {
      const handle = this.checkpoints.get(input.checkpoint ?? '');
      if (!handle) throw new SandboxFailure('staleCheckpoint', false);
      request.checkpoint = handle;
    }
    this.busy = true;
    const fresh = action === 'start' && (!!this.uncertain || !this.owner && !!this.last || start?.source === 'clean');
    let sent = false;
    try {
      // A transition with no acknowledgment may already have changed both ROM and revision.
      // Retire it before a new start. Never guess its lineage or resend a restore.
      if (fresh) await this.release();
      throwIfAborted(signal);
      if (!this.current(task)) throw new SandboxFailure('wrongSession', false);
      sent = true;
      const data = await abortable(this.connection.call(request, signal), signal);
      throwIfAborted(signal);
      if (!this.current(task)) throw new SandboxFailure('wrongSession');
      const { raw, scope } = verifyFrame(data, owner, (fresh || copy) && this.last ? 'restart' : action, this.last);
      if (input.segments) {
        const gestures = input.segments.flatMap(segment => segment.gestures)
          .map(g => 'chord' in g ? g.chord : [g.key]);
        if (raw.requested !== gestures.length || !isDeepStrictEqual(gestures.slice(0, raw.confirmed.length), raw.confirmed)) {
          throw new SandboxFailure('invalidFrame');
        }
      }
      this.last = scope;
      this.owner = owner;
      // Only a validated observation of the same native lineage can clear an uncertain transition.
      if (inspecting && raw.display) this.uncertain = undefined;
      if (action === 'restart' || copy || fresh) {
        this.checkpoints.clear();
        this.previous = undefined;
      }
      if (action === 'restore') {
        for (const key of saved.slice(saved.indexOf(input.checkpoint!) + 1)) this.checkpoints.delete(key);
      }
      let name: string | undefined;
      if (raw.checkpoint) {
        // Only local aliases can cross a model boundary. Restored branches cannot address later checkpoints.
        if (saved.length === 8) this.checkpoints.delete(saved[0]);
        name = 'c' + (++this.serial);
        this.checkpoints.set(name, raw.checkpoint);
      }
      return { raw, scope, checkpoint: name ?? input.checkpoint, fresh };
    } catch (error) {
      if (sent && ['start', 'restore', 'restart'].includes(action) && !confirmedUnsent(error)) {
        this.uncertain = owner;
        this.checkpoints.clear();
      }
      throw error;
    } finally {
      this.busy = false;
    }
  }
}

export interface VerifiedSandbox {
  source: Scope;
  application?: SandboxApplication;
  document: boolean;
}

export interface DeviceAction {
  action: 'start' | 'observe' | 'save' | 'restore' | 'restart' | 'run' | 'program';
  checkpoint?: string;
  segments?: ReturnType<typeof keyBatch.parse>['segments'];
  operation?: string;
  text?: string;
}

export function deviceAction(call: ToolCall): DeviceAction | undefined {
  const args = call.arguments;
  switch (call.name) {
    case 'start_sandbox': if (empty.safeParse(args).success) return { action: 'start' }; break;
    case 'read_sandbox': if (empty.safeParse(args).success) return { action: 'observe' }; break;
    case 'sandbox_keys': {
      const parsed = keyBatch.safeParse(args);
      if (parsed.success) return { action: 'run', ...parsed.data };
      break;
    }
    case 'sandbox_program': {
      const parsed = program.safeParse(args);
      if (parsed.success) return { action: 'program', ...parsed.data };
      break;
    }
    case 'sandbox_checkpoint': return checkpoint.safeParse(args).data;
  }
}

// A restore keeps the machine but changes what can count as evidence for this answer.
export class SandboxAttempt {
  private candidate?: ApplicationCandidate;
  private canOpenDocument = false;
  private readonly prefix = 'b' + randomUUID().slice(0, 8) + '-';
  private serial = 0;
  private paper?: PaperSnapshot;
  private visits = new Map<string, number>();
  private lastState?: string;
  private repeated = 0;
  private evidenceIDs = new Set<string>();
  attempt = 1;
  addedBytes = 0;
  inputs = 0;
  stalled = false;
  halted = false;
  recoveredClean = false;
  restores = 0;
  restarts = 0;
  latest?: SandboxEvidence;
  scope?: Scope;
  legends?: NativeFrame['legends'];

  private confirmedAction = false;

  constructor(readonly session: SandboxSession, readonly task: number, private readonly start?: ExplorationStart) {}

  current() { return this.session.current(this.task); }
  accepts(id: string) { return this.evidenceIDs.has(id); }
  receipts() { return Array.from(this.evidenceIDs); }

  // This status describes the last confirmed device activity, never the user's full task.
  get deviceStatus() {
    if (!this.current() || this.halted || !this.latest?.receipt) return 'unknown';
    if (!this.inputs) return 'readback';
    return this.confirmedAction ? 'verified' : 'partial';
  }

  delivery(): VerifiedSandbox | undefined {
    if (!this.candidate || !this.scope || !this.session.owns(this.scope) ||
        !this.latest?.receipt || this.halted || !this.confirmedAction) return;
    const application = this.candidate.proposal(this.latest);
    if (application || this.canOpenDocument) return {
      source: { ...this.scope }, application, document: this.canOpenDocument,
    };
  }

  async perform(input: DeviceAction, signal?: AbortSignal) {
    try {
      return await this.collect(input, signal);
    } catch (error) {
      // These local rejections happen before input. A lost reply, in contrast, may hide a write.
      if (!confirmedUnsent(error)) {
        this.latest = undefined;
        this.halted = true;
      }
      throw error;
    }
  }

  private async collect(input: DeviceAction, signal?: AbortSignal) {
    // Only the old evaluation fixtures need a command mirror or export plan.
    if (!this.start && (!this.candidate || input.action === 'restart' || input.action === 'restore')) {
      const { ApplicationCandidate } = await import('./application.js');
      this.candidate = new ApplicationCandidate();
    }
    const { raw, scope, checkpoint, fresh } = await this.session.invoke(this.task, input, signal, this.start);
    if (fresh) this.recoveredClean = true;
    const reset = input.action === 'restart' || input.action === 'restore';
    if (reset) {
      this.attempt++;
      if (input.action === 'restore') this.restores++;
      else this.restarts++;
      this.evidenceIDs.clear();
      this.addedBytes = 0;
      this.inputs = 0;
      this.paper = undefined;
    }
    const { evidence, paper } = evidenceFor(raw, this.attempt, this.prefix + (++this.serial), this.paper);
    retainAlgebraicValue(input.action, this.latest, evidence);
    this.scope = scope;
    this.legends = raw.legends ?? this.legends;
    this.halted = !evidence.receipt;
    if (evidence.receipt) {
      if (!paper || this.paper && evidence.printer?.addedBytes === undefined ||
          evidence.display?.kind === 'mainStack' && !evidence.stack) throw new SandboxFailure('missingReadback');
      this.candidate?.record(input, raw, evidence, this.paper, paper);
      // An observation or save may preserve a completed input, but must never
      // convert an error, a pending entry or a discarded branch into a success.
      const display = evidence.display!;
      const settled = !display.modifiers &&
        !['off', 'entry', 'editor', 'prompt', 'error', 'unknown'].includes(display.kind);
      this.confirmedAction = raw.outcome === 'completed' && settled &&
        (raw.confirmed.length > 0 || (input.action === 'observe' || input.action === 'save') &&
          this.confirmedAction && this.latest?.image?.data === evidence.image?.data &&
          isDeepStrictEqual(this.latest?.stack, evidence.stack) && !evidence.printer?.addedBytes);
      this.paper = paper;
      this.evidenceIDs.add(evidence.receipt);
      this.addedBytes += evidence.printer?.addedBytes ?? 0;
      this.inputs += raw.confirmed.length;
      this.canOpenDocument = !!raw.canOpenDocument;
      if (!this.start) {
        // Keep the original stall measurement only for the comparison suite.
        const state = JSON.stringify([evidence.display, evidence.stack, paper.bytes]);
        if (input.action !== 'save') this.repeated = state === this.lastState ? this.repeated + 1 : 0;
        this.lastState = state;
        const visits = (this.visits.get(state) ?? 0) + 1;
        this.visits.set(state, visits);
        this.stalled = this.repeated >= 3 || visits >= 6;
      }
    }
    this.latest = evidence;
    const { confirmed, submitted, requested, edges, outcome, stop, usage } = raw;
    return { ...evidence, confirmed, submitted, requested, edges, outcome, stop, usage, checkpoint };
  }
}
