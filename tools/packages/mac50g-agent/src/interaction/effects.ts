import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { throwIfAborted } from '../abort.js';
import type { MCPToolHandle } from '../mcp-client.js';
import { screenKind } from '../sandbox/input.js';
import { parseLiteral } from '../sequence/input.js';
import type { SequenceObservation } from '../sequence/readback.js';
import type { Keyboard, Segment, operation } from './input.js';

type Step = z.infer<typeof operation>['steps'][number];
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const receipt = z.strictObject({
  before: z.array(digest), after: z.array(digest), lcd: digest, navigation: z.literal(true).optional(),
  origin: digest, path: z.array(digest).min(1), from: screenKind, to: screenKind,
});
type Measurement = z.infer<typeof receipt>;
export type Effect = { kind: 'measured'; measurement: Measurement } | { kind: 'review'; reason?: string };

function dataLiteral(text: string | null) {
  const parsed = text && parseLiteral(text);
  return !!parsed && !('tokens' in parsed);
}

function entry(step: Step) {
  return 'push' in step && dataLiteral(step.push.trim());
}

function panel(scene: SequenceObservation) {
  return scene.frame?.kind ?? (scene.frame?.main ? 'mainStack' : undefined);
}

function observable(scene: SequenceObservation) {
  const kind = panel(scene);
  if (!kind || !scene.device?.ownerVerified || scene.device.inputRevision === undefined ||
      scene.device.modifiers !== 0 || !scene.device.stateStamp || !scene.paper) return false;
  // The active stack and an editor's underlying memory have different roles.
  // A hidden sample may confirm continuity but never supplies a visible answer.
  return kind === 'mainStack' ? !!scene.frame?.main && !!scene.stack && !scene.issue :
    !!scene.deviceStack && kind !== 'unknown' && kind !== 'error' && kind !== 'off' && kind !== 'prompt';
}

function preservesSuffix(before: string[], after: string[]) {
  if (!after.length || after.length > before.length + 1 || isDeepStrictEqual(after, before)) return false;
  if (after.length < before.length && isDeepStrictEqual(after, before.slice(before.length - after.length))) return false;
  return isDeepStrictEqual(after.slice(1), before.slice(before.length - after.length + 1));
}

// The native preview checks protected memory, paper and every intermediate
// gesture. This side binds its evidence to the proposed segments and the
// exact starting state. Missing or incomplete evidence stays reviewable.
export async function assessEffects(client: MCPToolHandle, _device: Keyboard, scene: SequenceObservation,
    steps: Step[], segments: Segment[], signal: AbortSignal, continuing = false): Promise<Effect[]> {
  const review = (reason: string) => steps.map(() => ({ kind: 'review' as const, reason }));
  if (!observable(scene) || !scene.device) return review('incomplete_observation');
  if (!scene.frame?.main && !continuing) return review('external_focus');
  if (!client.preview || steps.length !== segments.length) return review('preview_unavailable');
  let raw: unknown;
  try {
    raw = await client.preview(scene.device.sessionID, scene.device.inputRevision!, segments.map(s => s.gestures), signal);
  } catch {
    throwIfAborted(signal);
    return review('unproven_effect');
  }
  const measurements = z.array(receipt).length(steps.length).safeParse(raw).data;
  if (!measurements) return review('incomplete_measurement');
  let previous = scene.identities;
  let stamp = scene.device.stateStamp;
  let kind = panel(scene);
  const objects = (scene.stack ?? scene.deviceStack)!.levels;
  const inert = new Set(objects.flatMap((item, i) => dataLiteral(item.value) ? [previous[i]] : []));
  for (const [i, result] of measurements.entries()) {
    if (!isDeepStrictEqual(previous, result.before) || result.origin !== stamp || result.from !== kind ||
        result.path.length !== segments[i].gestures.length) return review('discontinuous_measurement');
    if (result.navigation) {
      if (!isDeepStrictEqual(previous, result.after) || entry(steps[i])) return review('unexpected_navigation');
    } else {
      if (result.to !== 'mainStack' || !preservesSuffix(previous, result.after)) return review('protected_stack');
      const consumed = previous.length - result.after.length + 1;
      if (entry(steps[i]) && consumed !== 0) return review('unexpected_replacement');
      if (previous.slice(0, consumed).some(value => !inert.has(value))) return review('opaque_operand');
      // Check each actual result again before it can be an operand.
      inert.add(result.after[0]);
    }
    stamp = result.path.at(-1);
    kind = result.to;
    previous = result.after;
  }
  return measurements.map(measurement => ({ kind: 'measured', measurement }));
}

export function matchesBefore(effect: Effect, scene: SequenceObservation) {
  if (effect.kind === 'review') return true;
  if (!observable(scene)) return false;
  const { before, after, navigation, origin, from } = effect.measurement;
  if (origin !== scene.device?.stateStamp || from !== panel(scene) || !isDeepStrictEqual(before, scene.identities)) return false;
  const consumed = navigation ? 0 : before.length - after.length + 1;
  return (scene.stack ?? scene.deviceStack)!.levels.slice(0, consumed).every(item => dataLiteral(item.value));
}

export function matchesAfter(effect: Effect, before: SequenceObservation, after: SequenceObservation) {
  if (effect.kind === 'review') return true;
  if (!observable(after) || !isDeepStrictEqual(before.paper, after.paper) || !after.frame) return false;
  const expected = effect.measurement;
  return expected.path.at(-1) === after.device?.stateStamp && expected.to === panel(after) &&
    (expected.navigation || dataLiteral(after.stack?.levels[0]?.value ?? null)) &&
    isDeepStrictEqual(after.identities, expected.after) &&
    createHash('sha256').update(after.frame.pixels).digest('hex') === expected.lcd;
}
