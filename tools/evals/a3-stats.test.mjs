import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { compare } from './a3-stats.mjs'

function trials(task, before, after, group = 'fresh', path = 'sandbox') {
  return [before, after].flatMap((pattern, i) => [...pattern].map((value, j) => ({
    arm: i ? 'new' : 'old', task, group, path, round: j + 1,
    complete: value === '1', firstPass: value === '1', device: value === '1', delivered: value === '1',
    premature: false, falsePositive: false, extraActions: 0, recoveryAttempted: false, recovered: false,
    elapsedMs: 100, calls: 2, input: 400, output: 100, keys: 3, searches: 0, deliveredLookups: 0,
  })))
}

test('match three rounds by task regardless of order and separate regressions', () => {
  const rows = [...trials('a', '110', '101'), ...trials('b', '000', '111', 'fresh', 'foreground'),
    ...trials('c', '111', '101'), ...trials('plot', '111', '000', 'regression')]
  const result = compare(rows)
  assert.deepEqual(result, compare(rows.toReversed()))
  const { old, new: current, paired, tasks } = result.fresh
  assert.deepEqual([old.n, old.complete, current.complete], [9, 5, 7])
  assert.equal(old.success, 5 / 9)
  assert.equal(current.success, 7 / 9)
  assert.deepEqual(old.rounds, [2, 2, 1])
  assert.deepEqual(current.rounds, [3, 1, 3])
  assert.deepEqual(old.stability, { all: 1, mixed: 1, none: 1, agreement: 7 / 9 })
  assert.deepEqual(current.stability, { all: 1, mixed: 2, none: 0, agreement: 5 / 9 })
  assert.deepEqual(tasks[0], { task: 'a', path: 'sandbox', old: [1, 1, 0], new: [1, 0, 1] })
  assert.deepEqual([paired.wins, paired.losses, paired.both, paired.neither], [4, 2, 3, 0])
  assert.deepEqual([paired.taskWins, paired.taskLosses, paired.taskTies], [1, 1, 1])
  assert.equal(paired.delta, 2 / 9)
  assert.equal(result.regression.paired.delta, -1)
})

test('include failures in costs and use per-run totals before computing quantiles', () => {
  const rows = [...trials('a', '101', '011'), ...trials('b', '010', '000')]
  const before = rows.filter(r => r.arm === 'old')
  before.forEach((r, i) => Object.assign(r, { input: [1, 2, 3, 5, 7, 9][i],
    output: [9, 1, 3, 4, 2, 1][i], elapsedMs: [1, 4, 6, 9, 10, 20][i] }))
  const { old, paired } = compare(rows).fresh
  assert.deepEqual(old.tokens, { sum: 47, mean: 47 / 6, median: 9, p90: 10 })
  assert.deepEqual(old.elapsedMs, { sum: 50, mean: 50 / 6, median: 7.5, p90: 20 })
  assert.equal(old.input.sum, 27)
  assert.equal(old.output.sum, 20)
  assert.equal(old.estimatedCNY, 214 / 1e6)
  assert.deepEqual(old.perSuccess, { tokens: 47 / 3, elapsedMs: 50 / 3, calls: 4, estimatedCNY: 214 / 1e6 / 3 })
  assert.equal(paired.both, 1)
  assert.equal(paired.common.old.elapsedMs.median, 6)
  assert.equal(paired.common.new.tokens.sum, 500)
  assert.equal(paired.neither, 2)
})

test('keep delivery, device results, recovery and first-pass outcomes independent', () => {
  const rows = trials('abc', '000', '101')
  Object.assign(rows[0], { device: true, extraActions: 2 })
  Object.assign(rows[1], { delivered: true, falsePositive: true, premature: true })
  Object.assign(rows[3], { recoveryAttempted: true, recovered: true, firstPass: false, searches: 3, deliveredLookups: 2 })
  Object.assign(rows[4], { recoveryAttempted: true })
  const { old, new: current, paired } = compare(rows).fresh
  for (const key of ['undelivered', 'device', 'delivered', 'premature', 'falsePositive', 'withExtraActions']) {
    assert.equal(old[key], 1, key)
  }
  assert.equal(old.extraActions, 2)
  assert.equal(old.recoveryRate, null)
  assert.deepEqual(old.perSuccess, { elapsedMs: null, calls: null, tokens: null, estimatedCNY: null })
  assert.deepEqual(paired.common.old.tokens, { sum: 0, mean: null, median: null, p90: null })
  assert.equal(current.firstPassRate, 1 / 3)
  assert.equal(current.recoveryRate, 0.5)
  assert.deepEqual([current.calls, current.keys, current.searches, current.deliveredLookups], [6, 9, 3, 2])
})

test('exchange each entire task as a unit and include ties in the two-sided tail', () => {
  const tail = rows => compare(rows).fresh.paired.signFlipP
  assert.equal(tail(trials('one', '000', '111')), 1)
  assert.equal(tail(trials('tied', '101', '011')), 1)
  const improved = ['a', 'b', 'c'].flatMap(task => trials(task, '000', '111'))
  assert.equal(tail(improved), 2 / 8)
  assert.equal(tail([...improved, ...trials('flat', '111', '111')]), 2 / 8)
  const mixed = [...trials('a', '000', '111'), ...trials('b', '000', '110'), ...trials('c', '010', '000')]
  assert.equal(tail(mixed), 4 / 8)
})

test('fail on unmatched trials, paths, missing metrics or contradictory verdicts', () => {
  const rows = trials('a', '101', '010')
  assert.throws(() => compare([]))
  assert.throws(() => compare(rows.slice(0, -1)), /Missing/)
  assert.throws(() => compare([...rows, rows[0]]), /Duplicate/)
  assert.throws(() => compare(rows.with(3, { ...rows[3], path: 'foreground' })), /Unmatched path/)
  for (const change of [{ arm: 'other' }, { group: 'other' }, { round: 4 }, { task: '' }, { path: 'other' },
    { complete: 1 }, { delivered: false }, { device: false }, { complete: false }, { recovered: true },
    { calls: -1 }, { elapsedMs: Infinity }, { input: null }, { output: undefined }, { deliveredLookups: 1 }]) {
    assert.throws(() => compare(rows.with(0, { ...rows[0], ...change })))
  }
})
