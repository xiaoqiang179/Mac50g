import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkSequenceClaim } from '../../packages/mac50g-agent/dist/src/verification.js'

// 仅保存原判题口径与题卡。历史的自然语言判定结果不得当作当前序列的核验结果。
test('历史声明、任务和故障题卡保留原有题号与顺序', () => {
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

test('结构化声明逐层逐字核对，层号、近似值、公式改写与打印副本不能替代原值', () => {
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
