import assert from 'node:assert/strict';
import test from 'node:test';
import { runWindows } from '../src/interaction/windows.js';
import type { Segment } from '../src/interaction/input.js';

const tap: Segment = { gestures: [{ key: 'one' }] };
const chord: Segment = { gestures: [{ chord: ['leftShift', 'quote'], ms: 90 }] };
const group: Segment = { gestures: [{ key: 'two' }, { key: 'enter' }] };
const batch = [tap, chord, group, tap, tap];

test('Local windows account for chord contacts and preserve global receipt numbering', async () => {
  const offsets: number[] = [];
  const { data } = await runWindows(batch, 3, async (steps, offset) => {
    offsets.push(offset);
    return { data: { remaining: 0, inputSent: true, receipts: steps.map((step, i) => ({ step: i + 1, value: step })) } };
  });
  assert.deepEqual(offsets, [0, 2, 4]);
  assert.equal(data.remaining, 0);
  assert.deepEqual(data.receipts, batch.map((value, i) => ({ step: i + 1, value })));
});

test('A device change, lost response, wake or budget boundary never runs a later window', async () => {
  for (const reason of [
    { error: 'device_changed', inputSent: false, step: 1 },
    { error: 'input_uncertain', inputSent: null }, { wake: 'confirmed', inputSent: true }, { remaining: 2 },
  ]) {
    let calls = 0;
    const { data } = await runWindows(batch, 3, async (steps, offset) => {
      calls++;
      if (offset) return { data: reason };
      return { data: { remaining: 0, inputSent: true, receipts: steps.map((_, i) => ({ step: i + 1 })) } };
    });
    assert.equal(calls, 2);
    assert.equal(data.remaining, 3);
    assert.deepEqual(data.receipts, [{ step: 1 }, { step: 2 }]);
    if (reason.inputSent === null) assert.equal(data.inputSent, null);
    if (reason.step) assert.equal(data.step, 3);
  }
});
