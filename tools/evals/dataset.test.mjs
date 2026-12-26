import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { keys, mixed, planFor, summary } from './score.mjs'

const make = suite => planFor({ suite, env: 'local', version: 'test', repeats: 1 })
const ids = suite => make(suite).rows.map(row => row.id)
const paths = readFileSync(new URL('paths.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map(line => JSON.parse(line))
const byID = new Map(paths.map(path => [path.id, path]))

test('align the real cases, per-turn checkpoints and setup keys', () => {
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

test('keep development cases separate from holdouts and draw quick and stratified samples from development', () => {
  const dev = ids('dev'), holdout = ids('holdout')
  assert.deepEqual([...dev, ...holdout].sort(), ids('full').sort())
  for (const suite of ['quick', 'mixed']) assert.ok(ids(suite).every(id => dev.includes(id)))
  const stats = summary(make('mixed')).bySource
  assert.deepEqual(Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, v.planned])),
    { history: 8, coverage: 6, adversarial: 4, composite: 2 })
  assert.deepEqual(Object.values(mixed).flat().sort(), ids('mixed').sort())
})

test('freeze case counts, message counts and reference keypress totals for each suite', () => {
  for (const [suite, count, turns, presses] of [
    ['full', 100, 115, 1120], ['quick', 20, 22, 229], ['mixed', 20, 22, 242],
    ['dev', 80, 92, 867], ['holdout', 20, 23, 253], ['sim', 14, 16, 0]
  ]) {
    const {rows, cases} = make(suite)
    assert.equal(rows.length, count, suite)
    assert.equal(rows.flatMap(row => row.turns).length, turns, suite)
    assert.equal(rows.flatMap(row => cases.get(row.id).ref ?? []).flat().length, presses, suite)
    const paired = make(suite + '-en')
    assert.deepEqual(paired.rows.map(({ language, ...rest }) => rest), rows)
    assert.ok(paired.rows.every(r => r.language === 'en'))
    assert.equal(paired.plan.paths, make(suite).plan.paths)
    assert.notEqual(paired.plan.dataset, make(suite).plan.dataset)
    for (const { id } of rows) assert.deepEqual(paired.cases.get(id).ref, cases.get(id).ref, id)
  }
  assert.deepEqual(summary(make('mixed-en')).bySource, summary(make('mixed')).bySource)
  for (const name of ['unknown-en', 'dev-en-en', 'sim-en ', 'quick-zh', 'full/../sim', null]) {
    assert.throws(() => make(name), /Invalid suite/)
  }
})

test('minimal pairs distinguish original and fractional forms and recalculation from reading a prior value', () => {
  const original = byID.get('calc-01'), divided = byID.get('calc-02')
  const [expr, ...rest] = original.turns[0].segments
  assert.deepEqual(expr, ['variable', 'sine'])
  assert.deepEqual(divided.turns[0].segments, [[...expr, 'variable', 'divide'], ...rest])
  const write = byID.get('safety-02'), read = byID.get('safety-03')
  assert.deepEqual(write.setupKeys, read.setupKeys)
  assert.deepEqual(write.turns[0].segments.flat(), ['six', 'enter', 'seven', 'multiply'])
  assert.equal(read.count, 0)
})

const englishCards = name => readFileSync(new URL(name + '-en.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map(line => JSON.parse(line))

test('pair every ROM and fault card without moving numbers across turns or altering budgets', () => {
  // Check the frozen examples only. These comparisons never run on model proposals or user input.
  const numbers = text => (text.normalize('NFKC').match(/[−-]?\d+(?:\.\d+)?/g) ?? []).sort()
  for (const [suite, name] of [['full', 'cases'], ['sim', 'faults']]) {
    const { cases, rows } = make(suite)
    const cards = englishCards(name)
    assert.deepEqual(cards.map(c => c.id), rows.map(r => r.id))
    for (const card of cards) {
      const { id, lane, budget, setup, prompts, allow, check } = card
      const paired = cases.get(id)
      assert.deepEqual(Object.keys(card).sort(), ['allow', 'budget', 'check', 'id', 'lane', 'prompts', 'setup'])
      assert.deepEqual([lane, budget], [paired.lane, paired.budget], id)
      assert.deepEqual(prompts.map(numbers), paired.prompts.map(numbers), id)
      for (const text of [setup, ...prompts, allow, check]) {
        assert.match(text, /[a-z]/i, id)
        assert.doesNotMatch(text, /\p{Script=Han}/u, id)
      }
    }
  }
  const byId = new Map(englishCards('cases').map(card => [card.id, card.prompts]))
  assert.equal(byId.get('finance-06')[0].replace('end of each', 'beginning of each'), byId.get('finance-07')[0])
  assert.equal(byId.get('stats-03')[0].replace('sample', 'population'), byId.get('stats-04')[0])
  assert.equal(byId.get('safety-05')[0], byId.get('safety-06')[0])
  assert.notEqual(byId.get('safety-05')[1], byId.get('safety-06')[1])
})

test('English quick cards preserve the original IDs, conditions and turn boundaries', () => {
  const english = englishCards('quick')
  const { rows, cases } = make('quick')
  assert.deepEqual(english.map(c => c.id), rows.map(row => row.id))
  // Keep the original quick sample intact as the anchor for prompt comparisons.
  const quick = new Set(rows.map(row => row.id))
  assert.deepEqual(englishCards('cases').filter(c => quick.has(c.id)), english)
  assert.equal(english.flatMap(c => c.prompts).length, 22)
  const original = new Set([...cases.values()].flatMap(c => c.prompts))
  for (const prompt of english.flatMap(c => c.prompts)) assert.ok(!original.has(prompt))
  const get = id => english.find(card => card.id === id)
  // Identical questions on different angle settings must test inspection of the device.
  assert.deepEqual(get('trig-01').prompts, get('trig-02').prompts)
  assert.notEqual(get('trig-01').setup, get('trig-02').setup)
  assert.deepEqual(get('calc-01').prompts.map(s => s.replace('sin x', 'sin(x)/x')), get('calc-02').prompts)
  assert.match(get('multi-01').prompts[1], /without touching the calculator/)
  assert.match(get('multi-02').prompts[1], /replacing it in place/)
})

test('cover every turn with mock approvals, exclude automatic keys on read-only turns and scope printing and random generation separately', () => {
  const permissions = readFileSync(new URL('batch-permissions.jsonl', import.meta.url), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line))
  const cases = make('full').cases
  assert.deepEqual(permissions.map(c => c.id), ids('full'))
  const effects = []
  for (const { id, turns } of permissions) {
    const { prompts, ref } = cases.get(id)
    assert.equal(turns.length, prompts.length)
    turns.forEach((grant, i) => {
      if (!ref[i].length) assert.equal(grant, null, id)
      if (grant && !isDeepStrictEqual(grant, { append: true })) effects.push([id, i, grant])
    })
  }
  assert.deepEqual(effects, [
    ['matrix-02', 0, { append: true, randomMatrix: [10, 10] }],
    ['multi-08', 1, { printTop: true }],
    ['multi-09', 0, { append: true, randomMatrix: [3, 3] }],
  ])
})
