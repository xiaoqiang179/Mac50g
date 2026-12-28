import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HP50gKeyName } from '@mac50g/shared';
import { deviceAction, SandboxSession, type DeviceAction } from '../src/sandbox/session.js';
import { PrivateROM } from './sandbox-fixture.js';

const header = "RAD XYZ HEX R= 'X'\n{HOME}\n";
const object = (digit: number) => Buffer.from([4, 1, 6, 2, 0, 7, 0, 0, 0, 0, digit, 0]).toString('base64');
const keys = (...names: HP50gKeyName[]): DeviceAction => ({
  action: 'run', segments: [{ gestures: names.map(key => ({ key })) }],
});
const enter = (text: string): DeviceAction => ({ action: 'program', operation: 'enter', text });
const evaluate: DeviceAction = { action: 'program', operation: 'evaluate' };

async function fixture(flag = '') {
  const native = new PrivateROM();
  const session = new SandboxSession(native);
  const turn = session.begin();
  let program: { body: string; depth: number } | undefined;
  async function send(action: DeviceAction, levels: number[], screen = '', paper = '') {
    native.change = frame => {
      frame.canOpenDocument = true;
      if (action.operation === 'enter') program = { body: action.text!, depth: levels.length - 1 };
      if (action.operation === 'evaluate') frame.confirmed = [['evaluate']];
      frame.display!.text = header.replace('{HOME}', '{HOME}' + flag) + screen;
      frame.stack = levels.map(object);
      if (screen === 'entry') {
        frame.display!.kind = 'entry';
        delete frame.stack;
      }
      if (paper) {
        frame.paperText = paper;
        frame.paperLines = paper.split('\n').length;
        frame.paper = Buffer.from(paper.replaceAll('\n', '\r\n') + '\r\n').toString('base64');
      }
      if (action.segments) {
        frame.confirmed = action.segments.flatMap(s => s.gestures.map(g => 'key' in g ? [g.key] : g.chord));
        frame.submitted = frame.requested = frame.confirmed.length;
        frame.edges = frame.confirmed.flatMap(group => [true, false].flatMap(pressed =>
          group.map((_, i) => ({ row: pressed ? i : group.length - 1 - i, mask: 1, pressed }))));
      }
      if (frame.confirmed[0]?.[0] === 'evaluate' && program) {
        frame.evaluation = { position: 1, ...program };
        program = undefined;
      }
    };
    return turn.perform(action);
  }
  await send({ action: 'start' }, [7]);
  return { send, turn, session, native };
}

test('derive independent operations across entry frames, preserving the raw suffix and exact source revision', async () => {
  const { send, turn, session } = await fixture();
  await send({ action: 'save' }, [7]);
  await send(keys('backspace'), []);
  await send({ action: 'restore', checkpoint: 'c1' }, [7]);
  await send(keys('two'), [], 'entry');
  await send(keys('enter', 'three', 'add'), [5, 7]);
  await send({ action: 'observe' }, [5, 7]);
  const offer = turn.delivery()!;
  assert.equal(offer.document, true);
  assert.equal(offer.source.revision, 1);
  assert.deepEqual(offer.application, { steps: [{ push: '2' }, { push: '3' }, { cmd: '+' }],
    expected: [{ level: 1, type: 'integer', value: '5' }], angle: 'RAD', prints: 0 });
  offer.application!.steps.length = 0;
  assert.equal(turn.delivery()!.application!.steps.length, 3);
  assert.deepEqual(turn.delivery()!.application!.expected.map(o => o.value), ['5']);
  session.begin();
  assert.equal(turn.delivery(), undefined);
});

test('translate only the compiled, evaluated subset into ordinary operations and fresh object prints', async () => {
  const { send, turn } = await fixture();
  await send(enter('2 3 +'), [0, 7], '1: « 2 3 + »');
  assert.equal(turn.delivery()!.application, undefined);
  await send(evaluate, [5, 7], '1: 5');
  await send(enter('PR1'), [0, 5, 7], '2: 5\n1: « PR1 »');
  await send(keys('evaluate'), [5, 7], '1: 5', '5');
  const plan = turn.delivery()!.application!;
  assert.deepEqual(plan.steps, [{ push: '2' }, { push: '3' }, { cmd: '+' }, { cmd: 'PR1' }]);
  assert.equal(plan.prints, 1);
  assert.doesNotMatch(JSON.stringify(plan), /keys|evaluate|program|paper|session/);
});

test('a displayed draft needs a matching executed operand and depth before foreground review', async () => {
  for (const evaluation of [undefined, { position: 1, body: '8 3 -', depth: 1 }, { position: 1, body: '2 3 +', depth: 0 }]) {
    const { send, turn, native } = await fixture();
    await send(enter('2 3 +'), [0, 7], '1: « 2 3 + »');
    native.change = frame => {
      frame.confirmed = [['evaluate']];
      frame.evaluation = evaluation;
      frame.display!.text = header + '1: 5';
      frame.stack = [object(5), object(7)];
      frame.canOpenDocument = true;
    };
    await turn.perform(evaluate);
    assert.equal(turn.delivery()?.application, undefined);
    assert.equal(turn.delivery()?.document, true);
  }
});

test('an unchanged read can retain the offer, but a changed or pending frame revokes it', async () => {
  const { send, turn } = await fixture();
  await send(keys('five', 'enter'), [5, 7]);
  await send({ action: 'save' }, [5, 7]);
  assert(turn.delivery()?.application);
  await send({ action: 'observe' }, [4, 7]);
  assert.equal(turn.deviceStatus, 'partial');
  assert.equal(turn.delivery(), undefined);
  await send(keys('one'), [], 'entry');
  assert.equal(turn.delivery(), undefined);
});

test('require every virtual copy to match the target and omit discarded experiments', async () => {
  for (const tape of ['5', '4\n5', '5\n5', '5\n5\n5']) {
    const { send, turn } = await fixture();
    await send(enter('5 PR1 PR1'), [0, 7], '1: « 5 PR1 PR1 »');
    await send(evaluate, [5, 7], '1: 5', tape);
    assert.equal(turn.delivery()!.application?.prints, tape === '5\n5' ? 2 : undefined);
  }
  const { send, turn } = await fixture();
  await send(keys('nine', 'enter'), [9, 7]);
  await send(keys('backspace'), [7]);
  await send(keys('five', 'enter'), [5, 7]);
  assert.deepEqual(turn.delivery()!.application?.steps, [{ push: '5' }]);
  await send(keys('nine', 'enter', 'backspace'), [5, 7]);
  assert.equal(turn.delivery()!.application, undefined);
});

test('one-shot and locked user keyboards never establish transferable input', async () => {
  for (const flag of [' 1US', ' USR']) {
    const { send, turn } = await fixture(flag);
    await send(keys('two', 'enter'), [9, 7]);
    assert.equal(turn.delivery()!.application, undefined);
  }
});

test('unproven inputs, old stack dependencies, changed suffixes and accidental printing stay private', async () => {
  for (const action of [keys('enter'), keys('soft1'), keys('rightShift', 'backspace', 'five', 'enter'),
    { action: 'run', segments: [{ gestures: [{ key: 'five', ms: 200 }, { key: 'enter' }] }] },
    { action: 'run', segments: [{ gestures: [{ chord: ['leftShift', 'five'] }] }] }] satisfies DeviceAction[]) {
    const { send, turn } = await fixture();
    await send(action, [5, 7]);
    assert.equal(turn.delivery()!.application, undefined);
  }
  for (const [levels, tape] of [[[5, 6], ''], [[5, 7], '5']] as [number[], string][]) {
    const { send, turn } = await fixture();
    await send(keys('five', 'enter'), levels, '1: 5', tape);
    assert.equal(turn.delivery()!.application, undefined);
  }
  for (const [text, shown = text] of [['2 3 +', '2 9 +'], ['2 3 +', '2 …'], ['RAND'], ['5 PR1'],
    ['5 PRST'], ['5 PRLCD'], ['5 STO'], ['IF 1 THEN 5 END'], ['5 +'], ['5 EVAL']]) {
    const { send, turn } = await fixture();
    await send(enter(text), [0, 7], '1: « ' + shown + ' »');
    await send(evaluate, [5, 7]);
    assert.equal(turn.delivery()!.application, undefined, text);
  }
  for (const name of ['document', 'verify', 'apply', 'sandbox_handoff']) {
    assert.equal(deviceAction({ id: name, name, arguments: {} }), undefined);
  }
});
