import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { throwIfAborted } from '../abort.js';
import type { MCPToolHandle } from '../mcp-client.js';
import { parseLiteral } from '../sequence/input.js';
import type { SequenceObservation } from '../sequence/readback.js';
import type { Keyboard, Segment, operation } from './input.js';

type Step = z.infer<typeof operation>['steps'][number];
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const receipt = z.strictObject({
  before: z.array(digest), after: z.array(digest), lcd: digest, navigation: z.literal(true).optional(),
});
type Measurement = z.infer<typeof receipt>;
export type Effect = { kind: 'measured'; measurement: Measurement } | { kind: 'review' };

function dataLiteral(text: string | null) {
  const parsed = text && parseLiteral(text);
  return !!parsed && !('tokens' in parsed);
}

function entry(step: Step) {
  return 'push' in step && dataLiteral(step.push.trim());
}

function stableStack(scene: SequenceObservation) {
  return scene.frame?.main && scene.stack && scene.paper && scene.device?.modifiers === 0 && !scene.issue;
}

// A preview cannot rule out arbitrary program behavior. Restrict its proof to
// direct, unmodified contacts on inert operands. Contextual keys, chords and
// executable names can always be submitted for an explicit separate decision.
function measurable(segment: Segment, keyboard: Keyboard) {
  const [gesture] = segment.gestures;
  if (segment.gestures.length !== 1 || !('key' in gesture)) return false;
  const cap = keyboard.legends?.find(item => item.key === gesture.key);
  return !!cap && !cap.liveLCDSlot;
}

function preservesSuffix(before: string[], after: string[]) {
  // A numeric operation may replace its operands with a result, or append a
  // value. Removing every level, dropping an object or touching deeper data
  // is outside this proof even if the device ended on the same screen.
  if (!after.length || after.length > before.length + 1 || isDeepStrictEqual(after, before)) return false;
  if (after.length < before.length && isDeepStrictEqual(after, before.slice(before.length - after.length))) return false;
  return isDeepStrictEqual(after.slice(1), before.slice(before.length - after.length + 1));
}

export async function assessEffects(client: MCPToolHandle, device: Keyboard, scene: SequenceObservation,
    steps: Step[], segments: Segment[], signal: AbortSignal): Promise<Effect[]> {
  const review = () => steps.map(() => ({ kind: 'review' as const }));
  if (!stableStack(scene) || !scene.device || scene.device.inputRevision === undefined) return review();
  // Neither the step type nor the printed legend establishes the effect.
  // Measure the exact contacts that would be sent, including literal entry.
  if (!client.preview || steps.length !== segments.length ||
      !steps.every((step, i) => entry(step) || measurable(segments[i], device))) return review();
  let raw: unknown;
  try {
    raw = await client.preview(scene.device.sessionID, scene.device.inputRevision, segments.map(s => s.gestures), signal);
  } catch {
    throwIfAborted(signal);
    return review();
  }
  const measurements = z.array(receipt).length(steps.length).safeParse(raw).data;
  if (!measurements) return review();
  let previous = scene.identities;
  const inert = new Set(scene.stack!.levels.flatMap((level, i) => dataLiteral(level.value) ? [previous[i]] : []));
  for (const [i, result] of measurements.entries()) {
    if (!isDeepStrictEqual(previous, result.before)) return review();
    if (result.navigation) {
      if (steps.length !== 1 || !measurable(segments[i], device) || !isDeepStrictEqual(previous, result.after)) return review();
    } else if (entry(steps[i])) {
      if (result.after.length !== previous.length + 1 || !isDeepStrictEqual(previous, result.after.slice(1))) return review();
    } else {
      if (!preservesSuffix(previous, result.after)) return review();
      const operands = previous.slice(0, previous.length - result.after.length + 1);
      if (operands.some(value => !inert.has(value))) return review();
    }
    // Recheck the produced object on the real device before consuming it.
    if (!result.navigation) inert.add(result.after[0]);
    previous = result.after;
  }
  return measurements.map(measurement => ({ kind: 'measured', measurement }));
}

export function matchesBefore(effect: Effect, scene: SequenceObservation) {
  if (effect.kind === 'review') return true;
  if (!stableStack(scene)) return false;
  const { before, after, navigation } = effect.measurement;
  if (!isDeepStrictEqual(before, scene.identities)) return false;
  const consumed = navigation ? 0 : before.length - after.length + 1;
  return scene.stack!.levels.slice(0, consumed).every(item => dataLiteral(item.value));
}

export function matchesAfter(effect: Effect, before: SequenceObservation, after: SequenceObservation) {
  if (effect.kind === 'review') return true;
  if (!isDeepStrictEqual(before.paper, after.paper) || !after.frame || after.device?.modifiers !== 0) return false;
  const expected = effect.measurement;
  return (expected.navigation || (!!stableStack(after) && dataLiteral(after.stack!.levels[0]?.value ?? null))) &&
    isDeepStrictEqual(after.identities, expected.after) &&
    createHash('sha256').update(after.frame.pixels).digest('hex') === expected.lcd;
}
