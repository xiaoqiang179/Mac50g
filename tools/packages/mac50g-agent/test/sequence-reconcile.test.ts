import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { RPL_PROLOG } from '@mac50g/shared';
import { preflightSequence, type PreparedSequence } from '../src/sequence/preflight.js';
import type { SequenceObservation } from '../src/sequence/readback.js';
import { reconcileUnknownStep, sameSequenceScene } from '../src/sequence/reconcile.js';
import { integer, observe, sample } from './sequence-sample.js';

const sessionID = randomUUID();
const lastWriteID = randomUUID();
const writeID = randomUUID();
const nibbles = (n: number) => Buffer.from(Array.from({ length: 5 }, (_, i) => (n >> (4 * i)) & 15));
const container = (prolog: number, ...values: string[]) => Buffer.concat([
  nibbles(prolog), ...values.map(v => Buffer.from(v, 'base64')), nibbles(RPL_PROLOG.SEMI),
]).toString('base64');
const dimensions = container(RPL_PROLOG.DOLIST, integer(2), integer(2));
const matrix = (...rows: number[][]) =>
  container(RPL_PROLOG.DOMATRIX, ...rows.map(row => container(RPL_PROLOG.DOMATRIX, ...row.map(integer))));

// Both raw RPL objects represent integer 2. Display text alone cannot identify the original.
const two = integer(2), otherTwo = nibbles(0x273c2).toString('base64');
const raw = (top: string, keys = 0, lines: string[] = [], bottom = integer(7)) => {
  const scene = sample([top, bottom]);
  const bytes = Buffer.from(lines.map(line => line + '\r\n').join(''));
  return {
    ...scene, sessionID, model: 'HP50g', rom: '2.15', ownerVerified: true, modifiers: 0,
    inputRevision: 9 + keys, lastWriteID: keys ? writeID : lastWriteID,
    printer: { ...scene.printer, text: lines.join('\n'), lineCount: lines.length,
      bytes: bytes.length, rawBase64: bytes.toString('base64') },
  };
};

function plan(before: SequenceObservation, cmd: 'PR1' | 'RANM'): PreparedSequence {
  const prep = preflightSequence({ steps: [{ cmd }] }, {
    intent: cmd === 'PR1' ? '打印栈顶' : '生成随机矩阵', inputs: [],
    stack: [{ level: 1, identity: before.identities[0], access: cmd === 'PR1' ? 'read' : 'replace' }],
    ...(cmd === 'PR1' ? { prints: [{ kind: 'object', target: { level: 1 } }] } : { generations: ['RANM'] }),
    maxDepth: 10, maxKeys: 32, maxElements: 100,
  }, {
    model: 'HP50g', rom: '2.15', ready: true,
    header: before.frame!.display!.text.split('\n')[0],
    stack: before.stack!, identities: before.identities,
    screenIdentity: createHash('sha256').update(before.frame!.pixels).digest('hex'),
  });
  assert.ok(!('result' in prep), JSON.stringify(prep));
  return prep;
}

test('Require the same device, main stack, input revision, object identities, six soft keys, and paper roll across turns', async () => {
  const saved = await observe(raw(two));
  assert.ok(sameSequenceScene(saved, await observe(raw(two))));
  const equivalent = await observe(raw(otherTwo));
  assert.deepEqual(saved.stack, equivalent.stack);
  assert.notDeepEqual(saved.identities, equivalent.identities);
  assert.ok(!sameSequenceScene(saved, equivalent));
  const altered: Array<(scene: SequenceObservation) => void> = [
    s => { s.issue = 'busy'; }, s => { delete s.device; },
    s => { delete s.device!.inputRevision; }, s => { s.device!.inputRevision = 11; },
    s => { s.device!.sessionID = randomUUID(); }, s => { s.device!.modifiers = 1; },
    s => { s.device!.lastWriteID = randomUUID(); }, s => { delete s.device!.lastWriteID; },
    s => { s.frame!.pixels[12] ^= 1; }, s => { s.frame!.main = false; },
    s => { s.frame!.display!.softkeys[1] = 'MOD'; }, s => { s.frame!.display!.text += '\n'; },
    s => { s.paper = null; }, s => { s.paper = { ...s.paper!, paperID: randomUUID() }; },
    s => { s.identities.reverse(); }, s => { s.nibbleCounts = []; },
  ];
  for (const alter of altered) {
    const scene = structuredClone(saved);
    alter(scene);
    assert.equal(sameSequenceScene(saved, scene), false, String(alter));
    assert.equal(sameSequenceScene(scene, saved), false, String(alter));
  }
  const changedROM = { ...raw(two), rom: '2.17' };
  assert.ok(!sameSequenceScene(saved, await observe(changedROM)));
  const legacy = { ...raw(two), inputRevision: undefined, lastWriteID: undefined };
  const old = await observe(legacy);
  assert.ok(!sameSequenceScene(old, old));
});

test('PR1 requires an exact write ID, key count, object, and one new printout', async () => {
  const before = await observe(raw(two, 0, ['2']));
  const attempted = plan(before, 'PR1');
  const keys = attempted.keyCount;
  const receipt = raw(two, keys, ['2', '2']);
  const after = await observe(receipt);
  const verify = (scene: SequenceObservation) => reconcileUnknownStep(before, scene, attempted, writeID);
  assert.ok(verify(after));
  for (const changed of [
    { ...receipt, inputRevision: undefined }, { ...receipt, lastWriteID: undefined },
    { ...receipt, inputRevision: 9 + keys - 1 }, { ...receipt, inputRevision: 9 + keys + 1 },
    { ...receipt, sessionID: randomUUID() }, { ...receipt, lastWriteID: randomUUID() },
    { ...receipt, modifiers: 1 }, { ...receipt, ownerVerified: false },
    { ...receipt, printer: { ...receipt.printer, paperID: randomUUID() } },
    raw(two, keys, ['2']), raw(two, keys, ['2', '2', '2']), raw(two, keys, ['2', '3']),
    raw(two, keys, ['3', '2']), raw(otherTwo, keys, ['2', '2']),
    raw(two, keys, ['2', '2'], integer(8)),
  ]) assert.equal(verify(await observe(changed)), false);
  assert.ok(!reconcileUnknownStep(before, after, attempted, ''));
  assert.ok(!reconcileUnknownStep(before, after, attempted, randomUUID()));
  const reused = { ...receipt, lastWriteID };
  assert.ok(!reconcileUnknownStep(before, await observe(reused), attempted, lastWriteID));
  assert.ok(!reconcileUnknownStep(before, after, { ...attempted, steps: [...attempted.steps, ...attempted.steps] }, writeID));
  assert.ok(!reconcileUnknownStep(before, after, { ...attempted, keyCount: keys - 1 }, writeID));
});

test('Reconcile uncertain RANM only for a trusted batch with the requested shape, intact old levels, and no extra print', async () => {
  const before = await observe(raw(dimensions));
  const attempted = plan(before, 'RANM');
  const keys = attempted.keyCount;
  const result = matrix([1, 2], [3, 4]);
  const after = await observe(raw(result, keys));
  assert.ok(reconcileUnknownStep(before, after, attempted, writeID));
  for (const changed of [
    raw(dimensions, keys), raw(matrix([1, 2]), keys), raw(two, keys), raw(result, keys, ['2']),
    raw(result, keys, [], integer(4)), { ...raw(result, keys), lastWriteID: randomUUID() },
  ]) assert.ok(!reconcileUnknownStep(before, await observe(changed), attempted, writeID));
  // A read-only check cannot establish generation from an unchanged matrix of the same dimensions.
  const prior = await observe(raw(result));
  assert.ok(!reconcileUnknownStep(prior, after, plan(prior, 'RANM'), writeID));
});
