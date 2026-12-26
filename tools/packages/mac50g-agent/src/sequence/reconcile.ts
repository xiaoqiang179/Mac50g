import { isDeepStrictEqual } from 'node:util';
import { startEvidence } from './evidence.js';
import { readPaper } from './paper.js';
import type { PreparedSequence } from './preflight.js';
import type { SequenceObservation } from './readback.js';
import { sequenceStackSchema } from './result.js';

// Require two stable main-stack reads under the current lock. Older snapshots
// without input revisions support recap only.
// Object bytes identify contents but cannot distinguish deletion followed by reentry of an identical value.
function trustedDevice(scene: SequenceObservation) {
  const { device, frame, stack, paper, identities, nibbleCounts } = scene;
  if (scene.issue || !device?.ownerVerified || device.model !== 'HP50g' || device.rom !== '2.15' ||
      !device.sessionID.trim() || device.modifiers !== 0 ||
      device.inputRevision === undefined || !Number.isSafeInteger(device.inputRevision) || device.inputRevision < 0 ||
      device.lastWriteID !== undefined && !device.lastWriteID.trim() ||
      !frame?.main || frame.verifiedEntry || !frame.display || !readPaper(paper) ||
      !stack || !sequenceStackSchema.safeParse(stack).success ||
      identities.length !== stack.depth || nibbleCounts.length !== stack.depth ||
      identities.some(id => !id) || nibbleCounts.some(n => !Number.isSafeInteger(n) || n < 5)) return;
  return device;
}

export function sameSequenceScene(saved: SequenceObservation, fresh: SequenceObservation): boolean {
  const device = trustedDevice(saved);
  if (!device || !isDeepStrictEqual(device, trustedDevice(fresh))) return false;
  // Compare the framebuffer and all six soft keys. Equivalent PNGs can have different encodings.
  return isDeepStrictEqual(saved.stack, fresh.stack) && isDeepStrictEqual(saved.identities, fresh.identities)
    && isDeepStrictEqual(saved.nibbleCounts, fresh.nibbleCounts) && isDeepStrictEqual(saved.paper, fresh.paper)
    && isDeepStrictEqual(saved.frame!.display, fresh.frame!.display)
    && Buffer.from(saved.frame!.pixels).equals(fresh.frame!.pixels);
}

export function reconcileUnknownStep(
  before: SequenceObservation, after: SequenceObservation, attempted: PreparedSequence, writeID: string,
): boolean {
  const prior = trustedDevice(before), latest = trustedDevice(after);
  // Require a receipt tied to the exact original key batch. Partial acceptance, identical reentry, and
  // other prints cannot fill gaps.
  if (!prior || !latest || prior.sessionID !== latest.sessionID || !writeID?.trim() ||
      prior.lastWriteID === writeID || latest.lastWriteID !== writeID || attempted.steps.length !== 1) return false;
  const [step] = attempted.steps;
  const [action] = step.actions;
  if (step.step !== 1 || step.entry || step.pending || step.actions.length !== 1 ||
      action.type !== 'cmd' || action.firstStep !== 1 || !isDeepStrictEqual(step.keys, action.command.keys) ||
      !step.keys.length || attempted.keyCount !== step.keys.length ||
      latest.inputRevision! - prior.inputRevision! !== step.keys.length) return false;
  // Verify only the attempted step's side effect. Leave unsent steps unconfirmed and send no keys here.
  if (!step.print && step.generation === undefined) return false;
  if (step.generation !== undefined && isDeepStrictEqual(before.identities, after.identities)) return false;
  const evidence = startEvidence(attempted, before);
  return !('result' in evidence) && evidence.record(after)?.result.status === 'completed';
}
