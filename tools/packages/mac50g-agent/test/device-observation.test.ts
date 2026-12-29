import assert from 'node:assert/strict';
import test from 'node:test';
import { readSequenceSnapshot } from '../src/sequence/readback.js';
import { Foreground } from '../src/interaction/foreground.js';
import { TaskHistory } from '../src/interaction/history.js';
import { TaskBudget } from '../src/interaction/budget.js';
import { idle, integer, sample } from './sequence-sample.js';

function panel(kind: string, value: number) {
  const scene = sample([integer(value)]);
  return { ...scene, model: 'HP50g', rom: '2.15', inputRevision: 10, modifiers: 0, sessionID: 'observation',
    display: { ...scene.display, kind } };
}

test('Keep stable object evidence independent of OCR and never promote a provisional stack into result history', async () => {
  const signal = new AbortController().signal;
  const history = new TaskHistory();
  let frame = panel('unknown', 7);
  const foreground = new Foreground({ signal, history, intent: 'Inspect the device.',
    budget: new TaskBudget({}, async () => assert.fail('An observation needs no input'), signal),
    open: async () => ({
      async listTools() { return []; }, async close() {},
      async callTool(name) {
        if (name === 'get_capabilities') return { keys: ['enter'] };
        if (name === 'get_status') return { ...idle(1), inputLocked: false };
        assert.equal(name, 'read_stack_snapshot');
        return frame;
      },
    }),
  });
  const first = (await foreground.read()).data;
  assert.equal(first.stack, null);
  assert.deepEqual(first.deviceStack, { visibility: 'unconfirmed', depth: 1,
    levels: [{ level: 1, type: 'integer', value: '7' }] });
  assert.equal(first.inputRevision, 10);
  assert.equal(first.main, false);
  frame = panel('unknown', 3);
  const changed = (await foreground.read()).data;
  assert.equal(changed.changed, true, 'Identical pixels must not hide changed RAM');
  assert.equal(changed.stack, null);
  assert.equal(foreground.verified, false);
  assert.equal((history.lookup({ level: 1 }) as { total: number }).total, 0);
  frame = panel('mainStack', 3);
  const confirmed = (await foreground.read()).data;
  assert.equal(confirmed.changed, true);
  assert.equal(confirmed.deviceStack, undefined);
  assert.deepEqual(confirmed.stack, { depth: 1, levels: [{ level: 1, type: 'integer', value: '3' }] });
});

test('Even an unreadable LCD retains object identity, paper and device owner, while malformed RAM stays unavailable', async () => {
  const raw = { ...panel('unknown', 5), display: null, ownerVerified: true };
  const read = () => readSequenceSnapshot({
    callTool: async name => name === 'get_status' ? idle(1) : raw,
  }, { intervalMs: 1, sessionID: 'observation' });
  const result = await read();
  assert.equal(result.deviceStack?.levels[0].value, '5');
  assert.equal(result.stack, null);
  assert.equal(result.identities.length, 1);
  assert.equal(result.device?.inputRevision, 10);
  assert.equal(result.paper?.bytes, 0);
  assert.equal(result.frame, null);
  raw.levels[0].nibbleCount++;
  const broken = await read();
  assert.equal(broken.deviceStack, undefined);
  assert.equal(broken.identities.length, 0);
});

test('Actual dialogs cannot borrow the main stack from visible rows underneath', async () => {
  const raw = panel('prompt', 5);
  const result = await readSequenceSnapshot({
    callTool: async name => name === 'get_status' ? idle(1) : raw,
  }, { intervalMs: 1 });
  assert.equal(result.stack, null);
  assert.equal(result.deviceStack?.depth, 1);
  assert.equal(result.frame?.kind, 'prompt');
  assert.equal(result.frame?.main, false);
});
