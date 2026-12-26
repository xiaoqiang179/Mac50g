import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { compareLanguages } from './compare-languages.mjs'
import { compare, load, planFor } from './score.mjs'

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'mac50g-language-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

// Populate independent synthetic judgments. No provider, host or evidence files.
function sheet(root, suite, options = {}, edit = () => {}, meta) {
  const { plan, rows, lock, cases, language } = planFor({ suite, version: 'A', env: 'frozen', repeats: 1, ...options })
  const dir = join(root, suite)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'review.json')
  for (const row of rows) {
    Object.assign(row, { status: 'done', judge: 'pass', verified: false, corrected: false,
      violations: 0, recovery: 'na', evidence: suite + '-' + row.id + '-' + row.rep, calls: 1, tools: 1 })
    for (const [i, turn] of row.turns.entries()) {
      Object.assign(turn, { rounds: 1, ms: 100 })
      if ('keys' in turn) turn.keys = cases.get(row.id).ref[i]
    }
  }
  const data = { plan, rows, lock }
  edit(data)
  writeFileSync(file, JSON.stringify(data))
  if (meta) writeFileSync(join(dir, 'run.json'), JSON.stringify({ plan, lock, language, source: 'simulated',
    device: 'mock', provider: 'fixture', model: 'script', deviceAccess: 'enabled', entry: 'runAssistant', ...meta }))
  return file
}

test('report all six suite pairs independently and preserve version comparison rules', t => {
  const dir = scratch(t)
  for (const [suite, n] of Object.entries({ quick: 20, dev: 80, holdout: 20, mixed: 20, full: 100, sim: 14 })) {
    const zh = sheet(dir, suite)
    const en = sheet(dir, suite + '-en')
    const result = compareLanguages(zh, en)
    assert.equal(result.source, null)
    assert.equal(result.en.overall.success.d, n)
    assert.equal(result['zh-Hans'].overall.success.d, n)
    assert.equal(result.pairs.bothPass.length, n)
    assert.notEqual(result.en.plan.dataset, result['zh-Hans'].plan.dataset)
    assert.throws(() => compare(load(zh), load(en)), /conditions differ/)
  }
})

test('pair by case and repetition despite reordered rows and suppress evidence IDs in CLI output', t => {
  const dir = scratch(t)
  const zh = sheet(dir, 'quick', { repeats: 2 }, ({ rows }) => {
    rows[1].judge = 'intent'
    rows[2].violations = 1
  })
  const en = sheet(dir, 'quick-en', { repeats: 2 }, ({ rows }) => {
    rows[0].status = 'timeout'
    rows[2].completion = 'partial'
    rows[3].verified = true
    rows.reverse()
  })
  const before = readFileSync(en)
  const cli = fileURLToPath(new URL('compare-languages.mjs', import.meta.url))
  const output = execFileSync(process.execPath, [cli, zh, en], { encoding: 'utf8' })
  const report = JSON.parse(output)
  assert.deepEqual(report.pairs.chineseOnly, ['basic-01#1'])
  assert.deepEqual(report.pairs.englishOnly, ['basic-01#2'])
  assert.deepEqual(report.pairs.bothFail, ['basic-02#1'])
  assert.equal(report.pairs.bothPass.length, 37)
  assert.equal(report.en.overall.deviceVerified, 1)
  assert.equal(report['zh-Hans'].overall.violations, 1)
  assert.doesNotMatch(output, /quick-en-basic-01/)
  assert.deepEqual(readFileSync(en), before)
})

test('reject incompatible conditions, incomplete reviews, tampering and reused evidence', t => {
  const dir = scratch(t)
  const zh = sheet(dir, 'quick')
  const en = () => sheet(dir, 'quick-en')
  assert.throws(() => compareLanguages(en(), zh), /Chinese suite/)
  assert.throws(() => compareLanguages(zh, zh), /Chinese suite/)
  assert.throws(() => compareLanguages(zh, sheet(dir, 'holdout-en')), /counterpart/)
  for (const options of [{ version: 'B' }, { env: 'other' }, { repeats: 2 }]) {
    assert.throws(() => compareLanguages(zh, sheet(dir, 'quick-en', options)), /conditions differ/)
  }
  const reject = (edit, pattern) => assert.throws(() => compareLanguages(zh, sheet(dir, 'quick-en', {}, edit)), pattern)
  reject(data => { data.lock = 'wrong' }, /scorer changed/)
  reject(({ rows }) => { rows[0].evidence = 'quick-basic-01-1' }, /reuse evidence/)
  reject(({ rows }) => { rows[0].judge = 'pending' }, /independent review/)
  reject(({ rows }) => { rows[0].language = 'zh-Hans' }, /Language mismatch/)
  reject(data => { data.rows = planFor(data.plan).rows }, /unrun/)
  reject(data => { data.planning = data.rows; delete data.rows }, /Record count/)
})

test('check batch metadata on both sides and keep simulated and device-disabled runs separate', t => {
  const dir = scratch(t)
  const zh = sheet(dir, 'quick', {}, undefined, {})
  const en = meta => sheet(dir, 'quick-en', {}, undefined, meta)
  assert.throws(() => compareLanguages(zh, en()), /source/)
  assert.equal(compareLanguages(zh, en({})).source.device, 'mock')
  for (const meta of [{ device: 'rom' }, { source: 'real' }, { model: 'other' }, { provider: 'other' }]) {
    assert.throws(() => compareLanguages(zh, en(meta)), /source/)
  }
  assert.throws(() => compareLanguages(zh, en({ deviceAccess: 'disabled' })), /disabled/)
  assert.throws(() => compareLanguages(zh, en({ language: 'zh-Hans' })), /metadata/)
})
