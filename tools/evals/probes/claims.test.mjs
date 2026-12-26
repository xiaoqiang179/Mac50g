import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkSequenceClaim } from '../../packages/mac50g-agent/dist/src/verification.js'

// Preserve historical cases and scoring rules. Old natural language verdicts cannot verify current sequences.
test('historical claim, task, and fault cases retain their original IDs and order', () => {
  for (const [file, groups] of [
    ['historical-cases.jsonl', [['C', 12], ['T', 8]]],
    ['../faults.jsonl', [['fault-', 14]]],
  ]) {
    const ids = groups.flatMap(([prefix, count]) =>
      Array.from({ length: count }, (_, i) => prefix + String(i + 1).padStart(2, '0')))
    const raw = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.deepEqual(raw.trim().split('\n').map(line => JSON.parse(line).id), ids)
  }
})

test('verify exact claims level by level without substituting indices, approximations, rewritten formulas, or print copies', () => {
  const values = ['42', '1.3E1', '1/4', 'X+2']
  const levels = values.map(value => ({ value }))
  const claim = { values, prints: 2 }
  assert.equal(checkSequenceClaim(claim, levels, 2).verified, true)
  for (const [index, wrong] of [[0, '1'], [0, '43'], [1, '13'], [2, '0.25'], [3, 'X-2']]) {
    const changed = values.with(index, wrong)
    const result = checkSequenceClaim({ values: changed, prints: 2 }, levels, 2)
    assert.deepEqual([result.verified, result.mismatch], [false, true])
  }
  for (const observed of [levels.toReversed(), levels.slice(1), [...levels, levels[0]]]) {
    assert.equal(checkSequenceClaim(claim, observed, 2).verified, false)
  }
  assert.equal(checkSequenceClaim(claim, levels, 1).verified, false)
  const missing = checkSequenceClaim(claim, levels.with(0, { value: null }), 2)
  assert.deepEqual([missing.readBack, missing.verified], [false, false])
})
