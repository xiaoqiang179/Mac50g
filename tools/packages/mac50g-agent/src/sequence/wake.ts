import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { throwIfAborted } from '../abort.js';
import { CalculatorSession } from '../calculator-session.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { SequenceDiagnostic } from './diagnostic.js';
import { observeMCP } from './device-trace.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import { checkReceipt } from './receipt.js';
import { describeScene, observeStage, type SequenceTrace } from './trace.js';

interface WakeRequest {
  before: SequenceObservation;
  client: MCPToolHandle;
  current: () => boolean;
  keys: string[];
  signal?: AbortSignal;
  trace?: SequenceTrace;
}

// Require a locally reviewed power-on step. ON cancels when awake, so skip
// it if the calculator woke during review.
export async function wakeForReview({ before, client, current, keys, signal, trace }: WakeRequest) {
  const session = new CalculatorSession(observeMCP(client, trace), { stopInputOnRelease: true });
  const device = before.device;
  const failure = (code: string, diagnostic: SequenceDiagnostic) => ({ code, diagnostic });
  const stale = failure('wake_changed', 'wakeChanged');
  const unknown = failure('wake_unknown', 'wakeUnknown');
  if (before.issue !== 'shutdown' || !device?.ownerVerified || device.inputRevision === undefined ||
      !before.paper || keys.length || !current()) return stale;
  const { sessionID } = device;
  let attempted = false;
  let after: SequenceObservation | undefined;
  let released;
  try {
    await observeStage(trace, 'wake_lock', () => session.lock(15_000, signal));
    const tools = session.tools;
    const fresh = await observeStage(trace, 'wake_recheck', () =>
      readSequenceSnapshot(tools, { power: 'review', sessionID, signal }), describeScene);
    if (!current() || !isDeepStrictEqual(before, fresh)) return stale;
    const writeID = randomUUID();
    const on = ['on'];
    attempted = true;
    const receipt = await observeStage(trace, 'wake_send', async () => {
      const raw = await tools.callTool('press_keys', { keys: on, holdMs: 60, intervalMs: 300, sessionID, writeID }, signal);
      return checkReceipt(raw, on);
    }, ({ failure, accepted }) => ({
      status: failure ? 'error' : 'ok', inputSent: failure ? failure.inputSent : true,
      accepted: failure?.inputSent === null ? null : accepted, error: failure,
    }), { keys: on });
    keys.push(...receipt.accepted);
    if (receipt.failure) return receipt.failure.inputSent === false ? stale : unknown;
    after = await observeStage(trace, 'wake_read', () =>
      readSequenceSnapshot(tools, { power: 'waking', sessionID, signal }), describeScene);
    // Require one completed tap matching this batch's count. Depth alone misses substitutions.
    if (after.device?.lastWriteID !== writeID || after.device.inputRevision !== device.inputRevision + 1) return unknown;
    if (!current() || after.issue || !after.frame?.main || !after.stack || after.device.modifiers !== 0 ||
        !isDeepStrictEqual(before.identities, after.identities) || !isDeepStrictEqual(before.paper, after.paper)) {
      return failure('wake_mismatch', 'wakeMismatch');
    }
  } catch {
    throwIfAborted(signal);
    return attempted ? unknown : stale;
  } finally {
    released = await observeStage(trace, 'wake_unlock', () => session.release(),
      result => result?.unlocked ? { status: 'ok' } : { status: 'unknown', error: { code: 'unlock_unknown' } });
  }
  if (!released?.unlocked) return failure('wake_unlock_failed', 'wakeUnlock');
  return after;
}
