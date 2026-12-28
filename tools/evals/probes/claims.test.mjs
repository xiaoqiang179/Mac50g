import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { measuredValues } from '../../packages/mac50g-agent/dist/src/task-verification.js'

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

test('host measurements preserve level order, precision and expressions independently of prose', () => {
  const values = ['42', '1.3E1', '1/4', 'X+2']
  const levels = values.map((value, i) => ({ level: i + 1, value }))
  const actual = measuredValues(levels)
  assert.deepEqual(actual, values)
  for (const [index, wrong] of [[0, '1'], [0, '43'], [1, '13'], [2, '0.25'], [3, 'X-2']]) {
    assert.notDeepEqual(actual, values.with(index, wrong))
  }
  assert.equal(measuredValues(levels.with(0, { level: 1, value: null })), undefined)
})
