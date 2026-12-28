import assert from 'node:assert/strict';
import test from 'node:test';
import { modelMessages } from '../src/providers/messages.js';
import { sequenceDelivery } from '../src/sequence/delivery.js';
import {
  sequenceReplySchema, sequenceResultSchema, sequenceStackSchema, type SequenceResult,
} from '../src/sequence/result.js';

const empty = { depth: 0, levels: [] };
const stack = { depth: 1, levels: [{ level: 1, type: 'integer', value: '73' }] };
const input = { steps: [{ push: '73' }, { cmd: 'DROP' }] };
const display = { text: 'RAD\n{HOME}', softkeys: ['A', '', '', 'D', '', ''] };
const printer = { available: true, text: '', bytes: 0 };
const steps = input.steps.map((op, i) => ({ step: i + 1, op, stack: i === 0 ? stack : empty }));
const result = { status: 'completed', executed: 2, total: 2, steps, stack: empty, display, printer };
const interrupted = {
  ...result, status: 'interrupted', steps: steps.slice(0, 1), executed: 1, stack,
  error: { code: 'cancelled', message: '已取消', step: 2, inputSent: false },
};

test('Cover every level from 1 through the bottom and distinguish empty, unknown, and missing', () => {
  const levels = Array.from({ length: 13 }, (_, i) => ({ level: i + 1, type: 'real', value: i + '.' }));
  const full = { depth: levels.length, levels };
  const unknown = { level: 1, type: 'unknown', value: null };
  for (const frame of [empty, full, { depth: 1, levels: [unknown] }]) {
    assert.deepEqual(sequenceStackSchema.parse(frame), frame);
  }
  for (const frame of [
    null, { depth: 1, levels: [] }, { ...full, levels: levels.slice(0, 10) },
    { ...full, levels: [...levels].reverse() }, { ...full, levels: levels.map(v => ({ ...v, level: 1 })) },
    { depth: 1, levels: [{ ...unknown, value: '73' }] }, { depth: 1, levels: [{ ...unknown, type: 'integer' }] },
    { depth: 1, levels: [{ ...unknown, type: 'string', raw: 'private' }] },
  ]) assert.equal(sequenceStackSchema.safeParse(frame).success, false);
});

test('Completion requires consecutive steps, full stacks, matching final state, six slots, and tape bytes', () => {
  assert.deepEqual(sequenceResultSchema.parse(result), result);
  for (const patch of [
    { executed: 1 }, { total: 1 }, { total: 0 }, { error: interrupted.error }, { stack: null },
    { stack }, { steps: steps.slice(1) }, { steps: [{ ...steps[0], step: 0 }, steps[1]] },
    { steps: [{ ...steps[0], stack: null }, steps[1]] }, { display: null },
    { display: { ...display, softkeys: display.softkeys.filter(Boolean) } },
    { display: { ...display, softkeys: [...display.softkeys, ''] } },
    { display: { ...display, pngBase64: 'private' } }, { printer: null }, { printer: { ...printer, text: '73' } },
    { printer: { available: false, text: null, bytes: null } }, { printer: { ...printer, bytes: -1 } },
    { verified: true },
  ]) assert.equal(sequenceResultSchema.safeParse({ ...result, ...patch }).success, false);
  const changed = { ...interrupted, stack: { depth: 1, levels: [{ ...stack.levels[0], value: '74' }] } };
  assert.equal(sequenceResultSchema.safeParse(changed).success, false);
});

test('Errors follow the confirmed prefix and include every attempted step without inventing later ones', () => {
  const failed = { ...interrupted, steps: [...interrupted.steps, { ...steps[1], stack }],
    error: { ...interrupted.error, inputSent: true } };
  assert.deepEqual(sequenceResultSchema.parse(interrupted), interrupted);
  assert.deepEqual(sequenceResultSchema.parse(failed), failed);
  for (const bad of [
    { ...interrupted, error: failed.error }, { ...failed, error: interrupted.error },
    { ...failed, executed: 2 }, { ...failed, error: { ...failed.error, step: 1 } },
    { ...failed, error: { ...failed.error, inputSent: null } },
    { ...interrupted, status: 'unknown' }, { ...failed, status: 'completed' },
    { ...interrupted, status: 'rejected' }, { ...failed, error: undefined },
  ]) assert.equal(sequenceResultSchema.safeParse(bad).success, false);
});

// This synthetic 1×1 PNG tests attachment transport only. It provides no evidence of screen contents.
const image = { type: 'image', mediaType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6FsAAAAASUVORK5CYII=' };

test('Tools and web events share one result schema and only the model receives a single LCD attachment', () => {
  const { message, event } = sequenceDelivery('T1', input, { result, lcd: image });
  const value: SequenceResult = event.result;
  assert.deepEqual(value, result);
  assert.equal(event.error, undefined);
  assert.ok(!JSON.stringify(event).includes(image.data));
  assert.deepEqual(message.content, [{ type: 'text', text: JSON.stringify(value) }, image]);
  for (const provider of ['claude', 'openai', 'deepseek'] as const) {
    const encoded = modelMessages([message], provider, provider === 'claude' ? 'messages' : 'chat');
    assert.equal(JSON.stringify(encoded).split(image.data).length, 2);
    assert.equal(encoded[0].role, 'tool');
    assert.equal(encoded.length, provider === 'claude' ? 1 : 2);
  }
  const stopped = sequenceDelivery('T2', input, { result: interrupted, lcd: null });
  assert.equal(stopped.event.error, '已取消');
  assert.equal(stopped.message.content.length, 1);
  assert.throws(() => sequenceDelivery('T3', { steps: [{ push: '74' }, input.steps[1]] }, { result, lcd: null }));
  for (const lcd of [undefined, { ...image, mediaType: 'image/jpeg' }, { ...image, data: 'AA==' },
    { ...image, data: 'data:image/png;base64,' + image.data }]) {
    assert.equal(sequenceReplySchema.safeParse({ result, lcd }).success, false);
  }
});
