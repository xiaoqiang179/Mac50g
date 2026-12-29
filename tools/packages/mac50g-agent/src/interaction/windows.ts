import type { Observation } from './foreground.js';
import type { Segment } from './input.js';

// The device bounds one measurement, not the number of steps in a proposal.
// Split only at existing readback boundaries. A gesture or object stays atomic.
function* windows(steps: Segment[], capacity: number) {
  let start = 0;
  let used = 0;
  for (const [index, step] of steps.entries()) {
    const contacts = step.gestures.reduce((sum, g) => sum + ('chord' in g ? g.chord.length : 1), 0);
    if (used && used + contacts > capacity) {
      yield { start, steps: steps.slice(start, index) };
      start = index;
      used = 0;
    }
    used += contacts;
  }
  yield { start, steps: steps.slice(start) };
}

export async function runWindows(steps: Segment[], capacity: number | undefined,
    execute: (steps: Segment[], offset: number) => Promise<Observation>): Promise<Observation> {
  const receipts: object[] = [];
  for (const window of windows(steps, capacity ?? Infinity)) {
    const result = await execute(window.steps, window.start);
    const { data } = result;
    if (window.start === 0 && window.steps.length === steps.length) return result;
    const completed = Array.isArray(data.receipts) ? data.receipts : [];
    for (const receipt of completed) receipts.push({ ...receipt, step: receipts.length + 1 });
    const remaining = steps.length - receipts.length;
    if (data.error || data.wake || data.remaining !== 0 || !remaining || completed.length !== window.steps.length) {
      return { ...result, data: { ...data, receipts, remaining,
        ...(typeof data.step === 'number' && { step: window.start + data.step }),
        ...(receipts.length && data.inputSent === false ? { inputSent: true } : {}),
      } };
    }
  }
  throw Error('A batch needs at least one step.');
}
