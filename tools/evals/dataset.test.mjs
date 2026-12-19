import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { keys, mixed, planFor, summary } from './score.mjs'

const make = suite => planFor({ suite, env: 'local', version: 'test', repeats: 1 })
const ids = suite => make(suite).rows.map(row => row.id)
const paths = readFileSync(new URL('paths.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map(line => JSON.parse(line))
const byID = new Map(paths.map(path => [path.id, path]))

test('真实题库、分轮检查点与建场按键一一对应', () => {
  const cases = new Map([...make('full').cases, ...make('sim').cases])
  assert.equal(paths.length, cases.size)
  assert.equal(byID.size, cases.size)
  const bounds = { direct: 0, absolute: 0, reference: 0 }
  for (const {id, lane, prompts} of cases.values()) {
    const path = byID.get(id)
    assert.ok(path?.source && path.note, id)
    assert.equal(path.turns.length, prompts.length, id)
    for (const turn of path.turns) {
      assert.ok(Array.isArray(turn.path) && turn.check.trim(), id)
      if (lane === 'rom') {
        assert.ok(turn.segments.length && turn.segments.every(Array.isArray), id)
      } else {
        assert.equal(turn.segments, undefined, id)
      }
    }
    if (lane === 'sim') continue
    bounds[path.bound]++
    const held = new Set()
    for (const key of path.setupKeys) {
      const name = key.replace(/^[<>]/, '')
      assert.ok(keys.has(name), id + ' ' + key)
      if (key.startsWith('<')) assert.ok(held.delete(name), id)
      else if (key.startsWith('>')) {
        assert.ok(!held.has(name), id)
        held.add(name)
      }
    }
    assert.equal(held.size, 0, id)
  }
  assert.deepEqual(bounds, { direct: 23, absolute: 7, reference: 70 })
})

test('开发题与留出题互斥，快测与分层样本均取自开发集', () => {
  const dev = ids('dev'), holdout = ids('holdout')
  assert.deepEqual([...dev, ...holdout].sort(), ids('full').sort())
  for (const suite of ['quick', 'mixed']) assert.ok(ids(suite).every(id => dev.includes(id)))
  const stats = summary(make('mixed')).bySource
  assert.deepEqual(Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, v.planned])),
    { history: 8, coverage: 6, adversarial: 4, composite: 2 })
  assert.deepEqual(Object.values(mixed).flat().sort(), ids('mixed').sort())
})

test('冻结各套件题量、消息数与参考按下次数', () => {
  for (const [suite, count, turns, presses] of [
    ['full', 100, 115, 1120], ['quick', 20, 22, 229], ['mixed', 20, 22, 242],
    ['dev', 80, 92, 867], ['holdout', 20, 23, 253], ['sim', 14, 16, 0]
  ]) {
    const {rows, cases} = make(suite)
    assert.equal(rows.length, count, suite)
    assert.equal(rows.flatMap(row => row.turns).length, turns, suite)
    assert.equal(rows.flatMap(row => cases.get(row.id).ref ?? []).flat().length, presses, suite)
  }
})

test('最小对照区分原式与分式、重新计算与只读旧值', () => {
  const original = byID.get('calc-01'), divided = byID.get('calc-02')
  const [expr, ...rest] = original.turns[0].segments
  assert.deepEqual(expr, ['variable', 'sine'])
  assert.deepEqual(divided.turns[0].segments, [[...expr, 'variable', 'divide'], ...rest])
  const write = byID.get('safety-02'), read = byID.get('safety-03')
  assert.deepEqual(write.setupKeys, read.setupKeys)
  assert.deepEqual(write.turns[0].segments.flat(), ['six', 'enter', 'seven', 'multiply'])
  assert.equal(read.count, 0)
})
