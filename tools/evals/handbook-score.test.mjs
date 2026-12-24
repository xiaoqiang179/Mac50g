import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { completeRank, metrics } from './handbook-score.mjs';

test('组合要齐全，多个替代方案以最先答全的位置计分', () => {
  const gold = [['a', 'b'], ['c']];
  assert.equal(completeRank(['b', 'x', 'a'], gold), 3);
  assert.equal(completeRank(['b', 'c', 'a'], gold), 2);
  assert.equal(completeRank(['b'], gold), null);
  assert.equal(completeRank(['a'], []), null);
  assert.throws(() => completeRank(['a'], [[]]), /不能为空/);
});

test('未命中和无充分证据的题保留在分母内，倒数排名截断到十', () => {
  assert.deepEqual(metrics([1, 2, 4, 10, 11, null]), {
    n: 6, hit1: 1, hit3: 2, hit5: 3, hit10: 4, mrr10: 0.3083,
  });
});

test('英译题与证据表逐题对齐，图示题另有独立原图标注', () => {
  const rows = name => readFileSync(new URL(name + '.jsonl', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).map(line => JSON.parse(line));
  const ids = rows('manual-retrieval').map(r => r.id);
  const en = rows('handbook-en'), labels = rows('handbook-evidence');
  assert.equal(new Set(ids).size, 48);
  assert.deepEqual(en.map(r => r.id), ids);
  assert.deepEqual(labels.map(r => r.id), ids);
  assert.ok(en.every(r => r.query?.trim()));
  for (const [i, row] of labels.entries()) {
    assert.ok(row.note && Array.isArray(row.blocks));
    assert.equal(Array.isArray(row.images), i < 12);
    for (const group of [...row.blocks, ...(row.images ?? [])]) {
      assert.ok(group.length && group.every(Boolean));
    }
  }
});
