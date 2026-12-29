import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskBudget, type Review } from '../src/interaction/budget.js';
import { Foreground } from '../src/interaction/foreground.js';
import { TaskHistory } from '../src/interaction/history.js';
import { countedFixture } from './sequence-host.js';
import { idle } from './sequence-sample.js';

const input = { purpose: 'Enter the next operand.', steps: [{ push: '2' }] };

async function setup() {
  const host = await countedFixture();
  const serve = host.transport.handle;
  const state = {
    locked: false, off: true, allow: true, acknowledged: true, denyInput: false,
    lost: false, opaque: false, changed: false, duringReview() {}, onDispatch() {},
  };
  let batch: string | undefined;
  const decisions: Parameters<Review>[0][] = [];
  const history = new TaskHistory();
  const signal = host.controller.signal;
  const budget = new TaskBudget({}, async prompt => {
    assert.equal(state.locked, false, 'Must release the input lease for each approval');
    decisions.push(prompt);
    state.duringReview();
    return state.allow;
  }, signal);
  host.transport.handle = async (name, args, stop) => {
    if (name === 'get_capabilities') return {
      keys: ['two', 'enter', 'on'],
      legends: ['two', 'enter', 'on'].map((key, i) => ({
        key, normal: ['2', 'ENTER', 'ON'][i], leftShift: '', rightShift: '', alpha: '',
      })),
    };
    if (name === 'lock_input') state.locked = true;
    if (name === 'unlock_input') state.locked = false;
    if (name === 'get_status') {
      return { ...idle(host.frames[host.count()].depth), inputLocked: state.locked, shutdown: state.off };
    }
    if (name === 'press_keys' && state.off) {
      assert.equal(state.locked, true);
      assert.deepEqual(args.keys, ['on']);
      if (state.denyInput) return { cancelled: true, accepted: [], rejected: [] };
      batch = String(args.writeID);
      state.off = false;
      state.onDispatch();
      if (state.lost) throw Error('Disconnected');
      return { cancelled: false, accepted: ['on'], rejected: [] };
    }
    const raw = await serve(name, args, stop);
    if (name !== 'read_stack_snapshot') return raw;
    const frame = raw as ReturnType<typeof host.raw> & { inputRevision: number };
    if (state.off) return { ...frame, available: false, reason: 'shutdown', levels: [], depth: null,
      shutdownIdentities: host.initial.identities, display: null };
    const active = state.changed ? host.raw(4) : frame;
    return { ...active, inputRevision: frame.inputRevision + (batch ? 1 : 0),
      ...(state.opaque && { display: { ...frame.display, kind: 'unknown' } }),
      ...(batch && !host.count() && { lastWriteID: state.acknowledged ? batch : 'another' }) };
  };
  const create = () => new Foreground({ open: async () => host.context.mcp, budget, history,
    signal, language: 'en', intent: 'Work with the current stack.' });
  return { state, host, history, create, decisions, foreground: create() };
}

test('Power acknowledgment survives ambiguous OCR and only a fresh proposal can operate the stack', async () => {
  const { foreground, host, state, decisions } = await setup();
  state.opaque = true;
  assert.equal((await foreground.read()).data.shutdown, true);
  assert.deepEqual(host.press(), []);
  const { data } = await foreground.run(input);
  assert.equal(data.wake, 'confirmed');
  assert.equal(data.taskInputSent, false);
  assert.equal(data.remaining, 1);
  assert.equal(data.changed, false);
  assert.equal(data.stack, null);
  assert.equal(data.kind, 'unknown');
  assert.equal(foreground.uncertain, false);
  assert.equal(foreground.verified, false);
  assert.equal(foreground.completed, 0);
  assert.deepEqual(host.press(), [['on']]);
  assert.equal(decisions.length, 1);
  state.opaque = false;
  await foreground.read();
  assert.equal((await foreground.run(input)).data.inputSent, true);
  assert.deepEqual(host.press(), [['on'], ['two', 'enter']]);
  assert.equal(foreground.verified, true);
});

test('An edit or early manual wake invalidates permission without claiming that a key was sent', async () => {
  for (const mode of ['awake', 'reentered', 'decline', 'notAccepted']) {
    const { foreground, host, state } = await setup();
    state.duringReview = () => {
      if (mode === 'awake') state.off = false;
      if (mode === 'reentered') host.reenter();
      if (mode === 'decline') state.allow = false;
      if (mode === 'notAccepted') state.denyInput = true;
    };
    const { data } = await foreground.run(input);
    assert.equal(data.inputSent, false, mode);
    assert.equal(state.locked, false);
    assert.equal(foreground.uncertain, false);
    assert.deepEqual(foreground.keys, []);
    assert.deepEqual(host.press(), mode === 'notAccepted' ? [['on']] : []);
    if (mode === 'awake') {
      assert.equal((await foreground.run(input)).data.error, 'read_foreground_first');
      assert.equal((await foreground.read()).data.inputRevision, 0);
    }
  }
});

test('Only the wake has been confirmed when the device objects changed during the transition', async () => {
  const { foreground, host, state } = await setup();
  state.onDispatch = () => { state.changed = true; };
  const { data } = await foreground.run(input);
  assert.equal(data.wake, 'confirmed');
  assert.equal(data.foregroundReadRequired, true);
  assert.equal(data.changed, true);
  assert.equal((await foreground.run(input)).data.error, 'read_foreground_first');
  assert.deepEqual(host.press(), [['on']]);
  assert.equal(foreground.uncertain, false);
  assert.equal(foreground.verified, false);
});

test('Losing a wake receipt or a write ID blocks further input without replay', async () => {
  for (const lost of [true, false]) {
    const { foreground, host, state } = await setup();
    state.lost = lost;
    state.acknowledged = lost;
    assert.equal((await foreground.run(input)).data.inputSent, null);
    assert.ok(foreground.uncertain);
    await foreground.read();
    assert.equal((await foreground.run(input)).data.error, 'input_suspended');
    assert.deepEqual(host.press(), [['on']]);
    assert.equal(state.locked, false);
  }
});

test('A confirmed wake cannot erase the preceding unresolved write across turns', async () => {
  const { history, create, host } = await setup();
  history.record({ role: 'foreground', type: 'failure', inputSent: null });
  await history.commit('Operate', '', 'script', '');
  const foreground = create();
  await foreground.read();
  assert.equal((await foreground.run(input)).data.wake, 'confirmed');
  await history.commit('Resume', '', 'script', '');
  assert.ok(history.needsReconciliation);
  assert.deepEqual(host.press(), [['on']]);
});

test('Sleep during a decision requires a new wake decision and never replays the approved suffix', async () => {
  const { foreground, host, state, decisions } = await setup();
  state.off = false;
  await foreground.read();
  state.duringReview = () => { state.off = true; };
  const { data } = await foreground.run(input);
  assert.equal(data.wake, 'confirmed');
  assert.equal(data.taskInputSent, false);
  assert.deepEqual(decisions.map(p => p.kind === 'task' && p.highImpact), [false, true]);
  assert.deepEqual(host.press(), [['on']]);
  assert.equal(state.locked, false);
});

test('A manual wake between passive read and first proposal cannot turn ON into a cancel key', async () => {
  const { foreground, host, state, decisions } = await setup();
  assert.equal((await foreground.read()).data.shutdown, true);
  state.off = false;
  const result = await foreground.run({ purpose: 'Wake up.', steps: [{ keys: ['on'] }] });
  assert.equal(result.data.error, 'manual_change');
  assert.equal(result.data.inputSent, false);
  assert.deepEqual(host.press(), []);
  assert.deepEqual(decisions, []);
  assert.equal(foreground.uncertain, false);
});

test('Takeover during wake preserves uncertainty without attempting the original operation', async () => {
  const { foreground, host, state } = await setup();
  state.onDispatch = () => host.controller.abort();
  await assert.rejects(foreground.run(input), { name: 'AbortError' });
  assert.deepEqual(host.press(), [['on']]);
  assert.equal(foreground.uncertain, true);
  assert.equal(foreground.completed, 0);
  assert.equal(state.locked, false);
});
