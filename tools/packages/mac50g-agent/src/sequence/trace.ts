import type { ConversationLog } from '../conversation-log.js';
import type { ConversationMessage } from '../providers/provider.js';
import { errorTextFor } from './diagnostic.js';
import type { SequenceObservation } from './readback.js';
import type { SequenceReply } from './result.js';

type Fields = Record<string, unknown>;
type Outcome = { status: string; error?: { code: string }; [key: string]: unknown };

export function sequenceTrace(log?: ConversationLog, iteration?: number, toolCallId?: string) {
  return log?.trace ? new SequenceTrace(log, iteration, toolCallId) : undefined;
}

// Persist readback values only. Keep device, lock, and roll identities
// and raw objects in the authorization layer.
export function observedScene(scene: SequenceObservation | undefined) {
  if (!scene) return null;
  const { device, frame, stack, issue } = scene;
  return {
    stack, issue, display: frame?.display ?? null, lcd: frame?.lcd ?? null,
    ...(scene.deviceStack && { unconfirmedDepth: scene.deviceStack.depth }),
    device: device && { model: device.model, rom: device.rom, modifiers: device.modifiers,
      inputRevision: device.inputRevision, ownerVerified: device.ownerVerified },
  };
}

export class SequenceTrace {
  constructor(private log: ConversationLog, private iteration?: number, private toolCallId?: string) {}

  write(type: 'sequence_stage' | 'agent_decision' | 'mcp_call' | 'device_step',
      stage: string, status: string, fields?: Fields) {
    try {
      // Give observers a copy so logger failures or callback edits cannot
      // affect authorization, keys, or waits.
      this.log.write(type, { phase: 'agent', iteration: this.iteration, toolCallId: this.toolCallId,
        ...structuredClone(fields), stage, status });
    } catch { /* Preserve the real outcome on trace failure. */ }
  }

  decision(stage: string, status: string, fields?: Fields) {
    this.write('agent_decision', stage, status, fields);
  }

  check(stage: string, outcome: object, fields?: Fields) {
    const reply = 'result' in outcome ? outcome as SequenceReply : undefined;
    const result = reply?.result;
    const error = result && result.status !== 'completed' ? result.error : undefined;
    this.write('sequence_stage', stage, error ? result!.status : 'ok',
      error ? { ...fields, error, errorText: errorTextFor(reply?.diagnostic),
        step: error.step, inputSent: error.inputSent } : fields);
  }

  context(before: ConversationMessage[], after: ConversationMessage[], sandbox = false) {
    if (before === after || sandbox && before.length === after.length && before.every((item, i) => item === after[i])) return;
    // compactMessages retains whole tool exchanges by reference and creates
    // only the summary. Number messages from 1.
    const kept = new Set(after);
    const original = new Map(before.map((m, i) => [m, i + 1]));
    const replaced = before.flatMap((m, i) => kept.has(m) ? [] : [i + 1]);
    this.decision('context_compression', 'ok', {
      beforeCount: before.length, afterCount: after.length,
      kept: after.flatMap(m => original.has(m) ? [original.get(m)] : []), replaced,
      summaries: after.flatMap((m, i) => original.has(m) ? [] : [i + 1]),
      reason: sandbox ? 'retain_sandbox_history_and_current_attempt' : 'retain_recent_turns_and_sequence_receipts',
    });
  }
}

// Return the original promise to preserve ordering across cancellation, locking, and cleanup. Classify
// errors by local stage alone.
export function observeStage<T>(trace: SequenceTrace | undefined, stage: string, run: () => Promise<T>,
    describe?: (value: T) => Outcome, fields?: Fields): Promise<T> {
  if (!trace) return run();
  const start = performance.now();
  trace.write('sequence_stage', stage, 'started', fields);
  function finish({ status, ...data }: Outcome) {
    trace!.write('sequence_stage', stage, status, { ...data, durationMs: Math.round(performance.now() - start) });
  }
  const failed = () => finish({ status: 'error', error: { code: stage + '_failed' } });
  try {
    const result = run();
    void result.then(value => finish(describe?.(value) ?? { status: 'ok' }), failed).catch(() => {});
    return result;
  } catch (error) {
    failed();
    throw error;
  }
}

export function describeScene(scene?: SequenceObservation): Outcome {
  if (scene?.issue === 'shutdown') return { status: 'ok', shutdown: true, scene: observedScene(scene) };
  const code = scene?.issue ?? (!scene?.stack || !scene.frame?.display ? 'incomplete_observation' : undefined);
  return { status: code ? 'error' : 'ok', scene: observedScene(scene), ...(code && { error: { code } }) };
}
