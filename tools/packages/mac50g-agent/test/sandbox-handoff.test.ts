import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrivateROM } from './sandbox-fixture.js';
import { SandboxSession } from '../src/sandbox/session.js';

async function fixture(result: object, access: 'explore' | 'inspect' = 'explore') {
  const native = new PrivateROM();
  const calls: Record<string, unknown>[] = [];
  const session = new SandboxSession({
    async call(args) {
      if (!['verify', 'document'].includes(String(args.action))) return native.call(args);
      calls.push(args);
      if (result instanceof Error) throw result;
      return result;
    },
  }, undefined, access);
  const turn = session.begin();
  await turn.perform({ action: 'start' });
  if (access === 'explore') await turn.perform({ action: 'save' });
  return { session, source: turn.scope!, calls, native };
}

test('a source check is passive, does not advance the receipt and rejects non-owners before native calls', async () => {
  const { session, source, calls, native } = await fixture({ ready: true });
  for (const field of Object.keys(source)) {
    await assert.rejects(session.handoff({ ...source, [field]: 'foreign' }, 'verify'), { code: 'wrongSession' });
  }
  assert.equal(calls.length, 0);
  assert(await session.handoff(source, 'verify'));
  assert(await session.handoff(source, 'verify'));
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(Object.keys(calls[0]).sort(), ['action', 'conversation', 'instance', 'revision', 'sequence', 'session', 'task']);
  assert.equal(native.calls.length, 2);
  assert.deepEqual(session.saved(), ['c1']);
  session.begin();
  await assert.rejects(session.handoff(source, 'verify'), { code: 'wrongSession' });
  const read = await fixture({ ready: true }, 'inspect');
  await assert.rejects(read.session.handoff(read.source, 'document'), { code: 'wrongSession' });
  assert.equal(read.calls.length, 0);
});

test('cancelling the chooser keeps the machine, but freezing retires all handles even if switching is declined', async () => {
  for (const [opened, retired] of [[false, false], [false, true], [true, true]]) {
    const { session, source, calls } = await fixture({ opened, retired });
    assert.equal(await session.handoff(source, 'document'), opened);
    assert.equal(session.owns(source), !retired);
    assert.deepEqual(session.saved(), retired ? [] : ['c1']);
    if (retired) await assert.rejects(session.handoff(source, 'document'));
    assert.equal(calls.length, 1);
  }
});

test('an ambiguous document reply cannot repeat a save or reactivate the source', async () => {
  for (const reply of [new Error('lost'), { opened: true, retired: false }, { opened: false, retired: true, path: 'injected' }]) {
    const { session, source, calls } = await fixture(reply);
    await assert.rejects(session.handoff(source, 'document'));
    await assert.rejects(session.handoff(source, 'document'));
    assert.equal(calls.length, 1);
    assert.deepEqual(session.saved(), []);
  }
});
