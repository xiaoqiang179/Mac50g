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

test('compare top-five order and first complete evidence rank per question, counting only distinct standalone figures', () => {
  const input = result();
  const row = compareQuestion(baseline, input);
  assert.deepEqual(row, { id: 'U', ids, evidence: 2, figures: ['x', 'y'], attached: 3, changed: false });
  input.results[2].images = [];
  const missing = compareQuestion(baseline, input);
  assert.equal(missing.attached, null);
  assert.equal(missing.changed, true);
  assert.equal(missing.expectedAttached, 3);
});

test('detect reordered non-evidence blocks, exclude sixth-place results and reject keyword fallback', () => {
  const input = result();
  const missed = { ...baseline, blocks: [['F']], vector: { ...baseline.vector, ids: [...ids, 'F'], evidence: 6 } };
  assert.equal(compareQuestion(missed, input).changed, false);
  input.results[3].id = 'E';
  input.results[4].id = 'D';
  assert.equal(compareQuestion(missed, input).changed, true);
  assert.throws(() => compareQuestion(baseline, { ...input, mode: 'text', fallback: 'vector_unavailable' }), /strict vector search/);
});
