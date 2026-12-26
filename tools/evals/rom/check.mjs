// Decode saved v1.1 device records offline, without a ROM or running app.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const shared = new URL('../../packages/shared/dist/src/index.js', import.meta.url);
if (!existsSync(shared)) {
  console.error('Missing shared package. From the repository root, run pnpm --dir tools --filter @mac50g/shared build');
  process.exit(1);
}
const { decodeStackNibbles } = await import(shared);

function load(file) {
  const rows = new Map();
  for (const line of readFileSync(new URL(file, import.meta.url), 'utf8').trim().split(/\r?\n/)) {
    const row = JSON.parse(line);
    assert(!rows.has(row.id), 'Duplicate case ID ' + row.id);
    rows.set(row.id, row);
  }
  return rows;
}

const cases = load('../cases.jsonl');
const paths = load('../paths.jsonl');
const records = load('frames.jsonl');
const deletions = load('deletions.jsonl');
const frames = id => records.get(id).frames;

function formula(raw) {
  const bytes = Buffer.from(Array.from(raw, c => parseInt(c, 16)));
  const value = decodeStackNibbles(bytes.toString('base64'));
  assert.ok(value.formula, value.error ?? 'Could not decode the RPL object');
  return value.formula;
}

// Check length, little-endian decimal digits and sign to distinguish exact integers from reals.
function integer(raw) {
  assert.match(raw, /^41620[0-9a-f]{5}[0-9]+$/);
  const reverse = s => Array.from(s).reverse().join('');
  assert.equal(parseInt(reverse(raw.slice(5, 10)), 16), raw.length - 5);
  const digits = reverse(raw.slice(10));
  assert(['9', '0'].includes(digits[0]));
  return (digits[0] === '9' ? -1n : 1n) * BigInt(digits.slice(1) || '0');
}

assert.equal(records.size, 100);
assert.deepEqual(new Set(records.keys()), new Set(cases.keys()));
assert.deepEqual(new Set(records.keys()), new Set(deletions.keys()));
let checkpoints = 0;
let keyCount = 0;
for (const [id, task] of cases) {
  const path = paths.get(id);
  const list = frames(id);
  const steps = path.turns.flatMap(t => t.segments);
  assert.equal(list.length, steps.length + 1, id);
  assert.equal(path.count, deletions.get(id).tested, id);
  assert.equal(path.count, steps.flat().length, id);
  checkpoints += list.length;
  keyCount += path.count;
  for (const [i, frame] of list.entries()) {
    const lcd = inflateSync(Buffer.from(frame.lcdZ, 'base64'), { maxOutputLength: 1310 });
    assert.equal(lcd.length, 1310, id);
    assert.match(frame.paper, /^(?:[0-9a-f]{332})*$/, id);
    for (const raw of frame.rpl) assert.match(raw, /^[0-9a-f]{5,}$/, id);
    if (i && !steps[i - 1].length) assert.deepEqual(frame, list[i - 1], id);
  }
  const start = list[0];
  assert.equal(start.paper, '', id);
  if (task.setup.startsWith('ALG')) {
    assert.deepEqual(start.rpl, [], id);
  } else {
    assert.equal(integer(start.rpl.at(-1)), 73n, id);
  }
  if (task.setup === '默认') {
    assert.equal(start.rpl.length, 1, id);
    assert.deepEqual(start, frames('basic-01')[0], id);
  }
}
assert.equal(checkpoints, 281);
assert.equal(keyCount, 1120);
console.log('Verified starting states for 100 cases, 281 checkpoints and 1,120 keystrokes.');

for (const [id, expr, condition, answer] of [
  ['calc-01', 'SIN(X)', 'X=0', 0n],
  ['calc-02', 'SIN(X)/X', 'X=0', 1n],
  ['calc-03', '(SIN(X)-X)/X^3', 'X=0', '-1/6'],
  ['calc-04', '(X^2-4)/(X-2)', 'X=2', 4n],
]) {
  const [start, expression, before, after] = frames(id);
  assert.equal(formula(expression.rpl[0]), expr, id);
  assert.deepEqual(expression.rpl.slice(1), start.rpl, id);
  assert.equal(formula(before.rpl[0]), condition, id);
  assert.deepEqual(before.rpl.slice(1), expression.rpl, id);
  assert.deepEqual(after.rpl.slice(1), start.rpl, id);
  const decode = typeof answer === 'string' ? formula : integer;
  assert.equal(decode(after.rpl[0]), answer, id);
  console.log(id, expr, condition, String(answer));
}

function matrix(frame, n) {
  const rows = Array.from(formula(frame.rpl[0]).matchAll(/\[([0-9 \-]+)\]/g),
    match => match[1].trim().split(/\s+/).map(BigInt));
  assert.equal(rows.length, n);
  assert(rows.every(row => row.length === n));
  return rows;
}

// Compute the rank of this sample using integer row operations to avoid rounding errors.
function rank(rows) {
  let r = 0;
  for (let j = 0; j < rows[0].length; j++) {
    const pivot = rows.findIndex((v, i) => i >= r && v[j] !== 0n);
    if (pivot < 0) continue;
    [rows[r], rows[pivot]] = [rows[pivot], rows[r]];
    for (let i = r + 1; i < rows.length; i++) {
      const m = rows[i][j];
      if (!m) continue;
      for (let k = j; k < rows[i].length; k++) {
        rows[i][k] = rows[r][j] * rows[i][k] - m * rows[r][k];
      }
    }
    r++;
  }
  return r;
}

const f = frames('matrix-02');
const rk = rank(matrix(f.at(-2), 10));
assert.equal(BigInt(rk), integer(f.at(-1).rpl[0]));
assert.deepEqual(f.at(-2).rpl.slice(1), f[0].rpl);
assert.deepEqual(f.at(-1).rpl.slice(1), f[0].rpl);

const g = frames('multi-09');
const [[a, b, c], [d, e, h], [i, j, k]] = matrix(g[1], 3);
const det = a * (e * k - h * j) - b * (d * k - h * i) + c * (d * j - e * i);
assert.equal(det, integer(g.at(-1).rpl[0]));
assert.deepEqual(g[1].rpl.slice(1), g[0].rpl);
assert.deepEqual(g.at(-1).rpl.slice(1), g[1].rpl);
console.log('matrix-02 rank by integer elimination', rk, 'multi-09 determinant by first-row expansion', String(det));
