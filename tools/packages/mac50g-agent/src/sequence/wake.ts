import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { throwIfAborted } from '../abort.js';
import { CalculatorSession } from '../calculator-session.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { SequenceDiagnostic } from './diagnostic.js';
import { observeMCP } from './device-trace.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import { checkReceipt, describeReceipt } from './receipt.js';
import { describeScene, observeStage, type SequenceTrace } from './trace.js';

interface WakeRequest {
  before: SequenceObservation;
  client: MCPToolHandle;
  current: () => boolean;
  keys: string[];
  signal?: AbortSignal;
  trace?: SequenceTrace;
  onDispatch?: () => void;
}

type WakeResult =
  | { status: 'not_sent'; scene?: SequenceObservation }
  | { status: 'unknown'; scene?: SequenceObservation }
  | { status: 'confirmed'; scene: SequenceObservation; preserved: boolean };

// Separate dispatch, physical acknowledgment and restored state. A stable
// wake can lead to a form or a partially recognized screen.
export async function wakeOnce(request: WakeRequest): Promise<WakeResult> {
  const { before, client, current, keys, signal, trace } = request;
  const device = before.device;
  if (before.issue !== 'shutdown' || !device?.ownerVerified || device.inputRevision === undefined ||
      !before.paper || keys.length || !current()) return { status: 'not_sent' };

  const session = new CalculatorSession(client, { stopInputOnRelease: true });
  const { sessionID } = device;
  const initialPresses: number = device.inputRevision;
  let attempted = false;
  let released;
  let result: WakeResult;
  async function execute(): Promise<WakeResult> {
    const tools = session.tools;
    const fresh = await observeStage(trace, 'wake_recheck', () =>
      readSequenceSnapshot(tools, { power: 'review', sessionID, signal }), describeScene);
    // ON cancels when already awake. Invalidated consent never follows an edit.
    if (!current() || !isDeepStrictEqual(before, fresh)) return { status: 'not_sent', scene: fresh };
    const writeID = randomUUID();
    const on = ['on'];
    throwIfAborted(signal);
    attempted = true;
    request.onDispatch?.();
    const receipt = await observeStage(trace, 'wake_send', async () => {
      const raw = await tools.callTool('press_keys', { keys: on, holdMs: 60, intervalMs: 300, sessionID, writeID }, signal);
      return checkReceipt(raw, on);
    }, describeReceipt, { keys: on });
    keys.push(...receipt.accepted);
    if (receipt.failure?.inputSent === false) return { status: 'not_sent' };
    const scene = await observeStage(trace, 'wake_read', () =>
      readSequenceSnapshot(tools, { power: 'waking', sessionID, signal }), describeScene);
    if (receipt.failure || !current() || scene.device?.lastWriteID !== writeID ||
        scene.device.inputRevision !== initialPresses + 1) return { status: 'unknown', scene };
    // A count and a matching write ID prove the completed tap. Continuity
    // additionally requires intact bytes and paper, independent of OCR.
    const preserved = !!(scene.stack ?? scene.deviceStack) &&
      isDeepStrictEqual(before.identities, scene.identities) && isDeepStrictEqual(before.paper, scene.paper);
    return { status: 'confirmed', scene, preserved };
  }

  try {
    await observeStage(trace, 'wake_lock', () => session.lock(15_000, signal));
    result = await execute();
  } catch {
    throwIfAborted(signal);
    result = { status: attempted ? 'unknown' : 'not_sent' };
  } finally {
    released = await observeStage(trace, 'wake_unlock', () => session.release(),
      value => value?.unlocked && value.cancelled ? { status: 'ok' } : { status: 'unknown', error: { code: 'unlock_unknown' } });
  }
  if (released && (!released.unlocked || !released.cancelled)) return { status: 'unknown' };
  return result;
}

// Frozen sequence comparisons require a verified main stack before they
// can execute their already compiled suffix. Interactive turns always replan.
export async function wakeForReview(request: WakeRequest) {
  const result = await wakeOnce({ ...request, client: observeMCP(request.client, request.trace) });
  const failure = (code: string, diagnostic: SequenceDiagnostic) => ({ code, diagnostic });
  if (result.status === 'not_sent') return failure('wake_changed', 'wakeChanged');
  if (result.status === 'unknown') return failure('wake_unknown', 'wakeUnknown');
  const after = result.scene;
  if (!result.preserved || after.issue || !after.frame?.main || !after.stack || after.device?.modifiers !== 0) {
    return failure('wake_mismatch', 'wakeMismatch');
  }
  return after;
}
