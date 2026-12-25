import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareQuestion } from './handbook-original.mjs';

const ids = ['A', 'B', 'C', 'D', 'E'];
const baseline = {
  id: 'U', blocks: [['A', 'B']], images: [['x', 'y']],
  vector: { ids, evidence: 2, attached: 3 },
};
function result() {
  const figure = imageId => ({ kind: 'figure', imageId });
  const images = [
    [figure('x'), { kind: 'inline', imageId: 'y' }], [figure('x'), { kind: 'region', imageId: 'y' }],
    [figure('y')], [], [],
  ];
  return { mode: 'vector', fallback: null, results: ids.map((id, i) => ({ id, rank: i + 1, images: images[i] })) };
}

test('前五对比按题核对顺序和证据最早齐备名次，附图只计去重后的独立插图', () => {
  const input = result();
  const row = compareQuestion(baseline, input);
  assert.deepEqual(row, { id: 'U', ids, evidence: 2, figures: ['x', 'y'], attached: 3, changed: false });
  input.results[2].images = [];
  const missing = compareQuestion(baseline, input);
  assert.equal(missing.attached, null);
  assert.equal(missing.changed, true);
  assert.equal(missing.expectedAttached, 3);
});

test('互换非证据块也报告顺序变化，旧第六名不算前五命中，关键词回退不得计分', () => {
  const input = result();
  const missed = { ...baseline, blocks: [['F']], vector: { ...baseline.vector, ids: [...ids, 'F'], evidence: 6 } };
  assert.equal(compareQuestion(missed, input).changed, false);
  input.results[3].id = 'E';
  input.results[4].id = 'D';
  assert.equal(compareQuestion(missed, input).changed, true);
  assert.throws(() => compareQuestion(baseline, { ...input, mode: 'text', fallback: 'vector_unavailable' }), /严格向量/);
});
