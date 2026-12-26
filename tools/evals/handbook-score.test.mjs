import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { completeRank, metrics } from './handbook-score.mjs';

test('reject missing or mismatched labels for an explicitly selected manual database', () => {
  const file = name => fileURLToPath(new URL(name, import.meta.url));
  // The test file stands in for a database. Validate the digest before opening or scoring it.
  const run = args => spawnSync(process.execPath,
    [file('handbook-score.mjs'), 'unused.jsonl', '--db', file('handbook-en.jsonl'), ...args],
    { encoding: 'utf8' });
  const missing = run([]);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /Provide --db and --labels together/);
  const mismatch = run(['--labels', file('handbook-evidence.jsonl')]);
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /do not match the index version/);
});

test('score the first complete evidence group across alternatives', () => {
  const gold = [['a', 'b'], ['c']];
  assert.equal(completeRank(['b', 'x', 'a'], gold), 3);
  assert.equal(completeRank(['b', 'c', 'a'], gold), 2);
  assert.equal(completeRank(['b'], gold), null);
  assert.equal(completeRank(['a'], []), null);
  assert.throws(() => completeRank(['a'], [[]]), /cannot be empty/);
});

test('include misses and insufficient evidence in the denominator and truncate reciprocal rank at ten', () => {
  assert.deepEqual(metrics([1, 2, 4, 10, 11, null]), {
    n: 6, hit1: 1, hit3: 2, hit5: 3, hit10: 4, mrr10: 0.3083,
  });
});

test('align English questions and evidence by ID with separate source image labels for illustration questions', () => {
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
