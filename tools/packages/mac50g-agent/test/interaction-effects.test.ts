import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { assessEffects, matchesAfter, matchesBefore } from '../src/interaction/effects.js';
import { operation, segments, type Keyboard } from '../src/interaction/input.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import type { SequenceObservation } from '../src/sequence/readback.js';
import { integer, observe, sample } from './sequence-sample.js';

const keys = ['multiply', 'mode', 'soft1', 'enter', 'four', 'leftShift'];
const keyboard: Keyboard = {
  keys, legends: keys.map((key, i) => ({
    key, normal: ['×', 'MODE', 'F1', 'ENTER', '4', '⇦'][i],
    leftShift: '', rightShift: '', alpha: '', ...(key === 'soft1' && { liveLCDSlot: 1 }),
  })),
};
const signal = new AbortController().signal;
const direct = { cmd: '×' };

async function state(...values: number[]) {
  const frame = { ...sample(values.map(integer)), sessionID: 'session', inputRevision: 23,
    ownerVerified: true, modifiers: 0, model: 'HP50g', rom: '2.15',
    stateStamp: createHash('sha256').update(JSON.stringify(values)).digest('hex') };
  const result = await observe(frame);
  assert.ok(result.frame?.main && result.stack && result.paper && result.device);
  return result;
}

function measurement(before: SequenceObservation, after: SequenceObservation) {
  return {
    before: [...before.identities], after: [...after.identities],
    from: before.frame!.kind ?? 'mainStack', to: after.frame!.kind ?? 'mainStack',
    origin: before.device!.stateStamp, path: [after.device!.stateStamp],
    lcd: createHash('sha256').update(after.frame!.pixels).digest('hex'),
  };
}

// A preview may only use the private measurement channel. Leave no working
// foreground tool for the assessment to accidentally invoke.
function inspect(scene: SequenceObservation, steps: object[], preview?: MCPToolHandle['preview'],
    device = keyboard, stop = signal) {
  const input = operation.parse({ steps, purpose: 'Ordinary stack arithmetic.' });
  const unexpected = async () => assert.fail('Effect assessment touched the live calculator');
  return assessEffects({ preview, listTools: unexpected, callTool: unexpected, close: unexpected },
    device, scene, input.steps, segments(input, device), stop);
}

test('Equivalent command, tap and held key require matching local effects, independent of their spelling', async () => {
  const start = await state(2, 3, 8);
  const end = await state(6, 8);
  const receipt = measurement(start, end);
  for (const step of [direct, { cmd: '*' }, { keys: ['multiply'] }, { keys: [{ key: 'multiply', ms: 80 }] }]) {
    const calls: unknown[] = [];
    const [effect] = await inspect(start, [step], async (session, revision, contacts, stop) => {
      calls.push({ session, revision, contacts, stop });
      return [receipt];
    });
    const held = 'keys' in step && typeof step.keys[0] === 'object';
    assert.deepEqual(calls, [{ session: 'session', revision: 23,
      contacts: [[held ? { key: 'multiply', ms: 80 } : { key: 'multiply' }]], stop: signal }]);
    assert.equal(effect.kind, 'measured');
    assert.ok(matchesBefore(effect, start));
    assert.ok(matchesAfter(effect, start, end));
    assert.equal(matchesBefore(effect, await state(2, 4, 8)), false);
    assert.equal(matchesAfter(effect, start, await state(5, 8)), false);
  }
});

test('Only a visible unmodified main stack with a valid revision can authorize an ordinary preview', async () => {
  const usable = await state(2, 3);
  const receipt = measurement(usable, await state(6));
  const [effect] = await inspect(usable, [direct], async () => [receipt]);
  assert.equal(effect.kind, 'measured');
  let previews = 0;
  const blocked: SequenceObservation[] = [
    { ...usable, frame: { ...usable.frame!, kind: 'entry', main: false }, stack: null, deviceStack: usable.stack! },
    { ...usable, frame: null, issue: 'missing_display' },
    { ...usable, device: { ...usable.device!, modifiers: 1 } },
    { ...usable, device: undefined, stamp: usable.device },
    { ...usable, paper: null },
  ];
  for (const scene of [...blocked, { ...usable, device: { ...usable.device!, inputRevision: undefined } }]) {
    const [result] = await inspect(scene, [direct], async () => { previews++; return [receipt]; });
    assert.equal(result.kind, 'review');
  }
  assert.equal(previews, 0);
  for (const scene of blocked) assert.equal(matchesBefore(effect, scene), false);
});

test('A missing, failed or redirected preview never promotes numeric text or a mathematical caption', async () => {
  const start = await state(2, 3);
  const redirected = structuredClone(keyboard);
  const fake = redirected.legends!.find(item => item.key === 'mode')!;
  fake.normal = '4';
  redirected.legends!.find(item => item.key === 'four')!.normal = 'MODE';
  const literal = { push: '4' };
  const input = operation.parse({ purpose: 'Enter a number.', steps: [literal] });
  assert.deepEqual(segments(input, redirected)[0].gestures, [{ key: 'mode' }, { key: 'enter' }]);
  for (const step of [literal, direct]) {
    assert.equal((await inspect(start, [step]))[0].kind, 'review');
    assert.equal((await inspect(start, [step], async () => { throw Error('Unavailable'); }))[0].kind, 'review');
  }
  assert.equal((await inspect(start, [literal], undefined, redirected))[0].kind, 'review');
  const cleared = measurement(start, await state());
  assert.equal((await inspect(start, [literal], async () => [cleared], redirected))[0].kind, 'review');
  fake.normal = '+';
  assert.equal((await inspect(start, [{ cmd: '+' }], async () => [cleared], redirected))[0].kind, 'review');
});

test('Reject deletion, altered older objects, printer activity and extra fields on an otherwise plausible receipt', async () => {
  const start = await state(2, 3, 8);
  const end = await state(6, 8);
  const receipt = measurement(start, end);
  for (const result of [
    measurement(start, await state()), measurement(start, await state(3, 8)),
    measurement(start, await state(6, 7)), measurement(await state(4, 3, 8), end),
    { ...receipt, lcd: 'invalid' }, { ...receipt, paperBytes: 1 }, { ...receipt, raw: 'private' },
    { ...receipt, navigation: true },
  ]) {
    assert.equal((await inspect(start, [direct], async () => [result]))[0].kind, 'review');
  }
  const [effect] = await inspect(start, [direct], async () => [receipt]);
  assert.equal(effect.kind, 'measured');
  const replaced = { ...end.paper!, paperID: 'different' };
  const printed = { ...end.paper!, bytes: 1, rawBase64: 'QQ==', text: 'A', lineCount: 1 };
  for (const paper of [null, replaced, printed]) assert.equal(matchesAfter(effect, start, { ...end, paper }), false);
  const changed = Buffer.from(end.frame!.pixels);
  changed[0] ^= 1;
  assert.equal(matchesAfter(effect, start, { ...end, frame: { ...end.frame!, pixels: changed } }), false);
});

test('A chained receipt must account for every segment and each preceding result', async () => {
  const start = await state(2, 8);
  const middle = await state(4, 2, 8);
  const end = await state(8, 8);
  const first = measurement(start, middle);
  first.path.unshift(first.origin);
  const second = measurement(middle, end);
  const steps = [{ push: '4' }, direct];
  for (const result of [[first], [second, first], [first, { ...second, before: first.before }]]) {
    const effects = await inspect(start, steps, async () => result);
    assert.deepEqual(effects.map(effect => effect.kind), ['review', 'review']);
  }
  const [enter, compute] = await inspect(start, steps, async () => [first, second]);
  assert.equal(enter.kind, 'measured');
  assert.ok(matchesAfter(enter, start, middle));
  assert.ok(matchesBefore(compute, middle));
  assert.equal(matchesBefore(compute, start), false);
  const hidden = await state(4, 2, 8);
  hidden.stack!.levels[0] = { level: 1, type: 'unknown', value: null };
  assert.equal(matchesAfter(enter, start, hidden), false);
  assert.equal(matchesBefore(compute, hidden), false);
  hidden.stack!.levels[0] = { level: 1, type: 'name', value: "'PROGRAM'" };
  assert.equal(matchesAfter(enter, start, hidden), false);
  assert.equal(matchesBefore(compute, hidden), false);
});

test('Keep unrelated opaque levels intact and never trust an opaque operand or result based on identity alone', async () => {
  const start = await state(2, 3, 8);
  const end = await state(6, 8);
  const receipt = measurement(start, end);
  start.stack!.levels[2] = { level: 3, type: 'unknown', value: null };
  end.stack!.levels[1] = { level: 2, type: 'unknown', value: null };
  const [allowed] = await inspect(start, [direct], async () => [receipt]);
  assert.equal(allowed.kind, 'measured');
  assert.ok(matchesBefore(allowed, start));
  assert.ok(matchesAfter(allowed, start, end));
  end.stack!.levels[0] = { level: 1, type: 'name', value: "'PROGRAM'" };
  assert.equal(matchesAfter(allowed, start, end), false);
  start.stack!.levels[1] = { level: 2, type: 'unknown', value: null };
  assert.equal((await inspect(start, [direct], async () => [receipt]))[0].kind, 'review');
  assert.equal(matchesBefore(allowed, start), false);
});

test('A panel measurement needs a continuous path and cannot silently consume an operand', async () => {
  const start = await state(2, 3);
  const receipt = { ...measurement(start, start), navigation: true, to: 'form' };
  for (const step of [{ keys: ['soft1'] }, { cmd: 'F1' },
    { keys: [{ chord: ['leftShift', 'mode'] }] }, { keys: ['leftShift', 'mode'] }]) {
    const stale = { ...receipt, origin: 'f'.repeat(64) };
    assert.equal((await inspect(start, [step], async () => [stale]))[0].kind, 'review');
  }
  const [effect] = await inspect(start, [{ keys: ['mode'] }], async () => [receipt]);
  assert.equal(effect.kind, 'measured');
  const panel = { ...start, frame: { ...start.frame!, main: false, kind: 'form' as const },
    stack: null, deviceStack: start.stack! };
  assert.ok(matchesAfter(effect, start, panel));
  assert.equal(matchesAfter(effect, start, { ...panel, identities: panel.identities.slice(1) }), false);
});

test('Cancellation of an isolated preview never falls through to a manual dispatch', async () => {
  const stop = new AbortController();
  await assert.rejects(inspect(await state(2, 3), [direct], async () => {
    stop.abort();
    throw Error('Disconnected during cancellation.');
  }, keyboard, stop.signal), { name: 'AbortError' });
});
