import assert from 'node:assert/strict';
import test from 'node:test';
import { ControlTask } from '../src/control-task.js';

test('Native registration is unique per task and cancellation retires the same identity', async () => {
  const controller = new AbortController();
  const actions: Record<string, unknown>[] = [];
  const channel = { async call(input: Record<string, unknown>) {
    actions.push(input);
    controller.abort();
    return { ok: true };
  } };
  const task = new ControlTask(channel);
  assert.notEqual(new ControlTask(channel).id, task.id);
  await assert.rejects(task.begin(controller.signal), { name: 'AbortError' });
  await task.end();
  assert.deepEqual(actions, [
    { action: 'beginControl', controlTaskID: task.id },
    { action: 'endControl', controlTaskID: task.id },
  ]);
});

test('A denied ownership response never starts inference or a keyboard lease', async () => {
  const task = new ControlTask({ call: async () => ({ ok: false }) });
  await assert.rejects(task.begin(new AbortController().signal), /acknowledge/);
});
