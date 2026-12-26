import assert from 'node:assert/strict';
import test from 'node:test';
import { checkReceipt } from '../src/sequence/receipt.js';

const keys = ['one', 'one', 'enter'];
const all = { accepted: keys, rejected: [], cancelled: false };

test('Match repeated keys by position and require correct length, order, and an explicit uncancelled receipt', () => {
  assert.deepEqual(checkReceipt(all, keys), { accepted: keys });
  for (let i = 0; i <= keys.length; i++) {
    for (const cancelled of [true, false]) {
      if (i === keys.length && !cancelled) continue;
      const accepted = keys.slice(0, i);
      const receipt = checkReceipt({ ...all, accepted, cancelled }, keys);
      assert.deepEqual(receipt.accepted, accepted);
      assert.equal(receipt.failure?.inputSent, i > 0);
      assert.equal(receipt.failure?.code, cancelled ? 'press_cancelled' : 'partial_press');
    }
  }
});

test('Invalid receipts record no keys and cannot justify retrying an uncertain write as zero input', () => {
  for (const invalid of [null, 3, {}, { accepted: [] }, { ...all, rejected: ['enter'] },
    { ...all, cancelled: 0 }, { ...all, accepted: 'one' }, { ...all, accepted: ['one', 'enter'] },
    { ...all, accepted: [...keys, 'enter'] }, { ...all, accepted: new Array(3) }]) {
    const receipt = checkReceipt(invalid, keys);
    assert.equal(receipt.failure?.inputSent, null);
    assert.deepEqual(receipt.accepted, []);
  }
});
