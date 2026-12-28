// Scripted providers only. No credential lookup, ROM, socket, or experiment directory.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { emptyHandbook } from '../packages/mac50g-agent/dist/src/handbook-content.js'
import { draftSequence } from '../packages/mac50g-agent/dist/src/sequence/review.js'
import { batchReview, runBatch, trial } from './agent.mjs'
import { withHost } from './host.mjs'
import { renderReport } from './report.mjs'
import { compare, load, planFor, summary } from './score.mjs'
import { scene } from './sequence/preflight-fixtures.mjs'

const english = { suite: 'quick-en', repeats: 1, version: 'test', env: 'offline' }
const en = planFor(english)
const zh = planFor({ ...english, suite: 'quick' })
const dev = planFor({ ...english, suite: 'dev' })
const read = file => JSON.parse(readFileSync(file, 'utf8'))
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mac50g-quick-en-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('freeze the English suite independently while sharing all 22 device paths and budgets', () => {
  assert.equal(en.plan.language, 'en')
  assert.equal(en.plan.lane, 'rom')
  assert.equal(en.plan.paths, zh.plan.paths)
  assert.notEqual(en.plan.dataset, zh.plan.dataset)
  assert.notEqual(en.lock, zh.lock)
  assert.equal(en.cases.size, 20)
  assert.deepEqual(en.rows.map(r => r.id), zh.rows.map(r => r.id))
  assert.equal(en.rows.flatMap(r => r.turns).length, 22)
  assert.equal(en.rows.flatMap(r => en.cases.get(r.id).ref.flat()).length, 229)
  for (const [id, card] of en.cases) {
    const paired = zh.cases.get(id)
    assert.equal(card.budget, paired.budget)
    assert.deepEqual(card.ref, paired.ref)
    assert.ok(Object.isFrozen(card.prompts))
  }
  assert.throws(() => compare(zh, en), /conditions differ for suite/)
})

test('initialize and score English reviews without accepting a Chinese row, relabeling or overwriting', t => {
  const dir = scratch(t)
  const file = join(dir, 'review.json')
  const cli = (...args) => execFileSync(process.execPath, [fileURLToPath(new URL('score.mjs', import.meta.url)), ...args],
    { encoding: 'utf8', stdio: 'pipe' })
  const init = () => cli('init', 'quick-en', '1', english.version, english.env, file)
  init()
  assert.throws(init, /already exists/)
  const review = read(file)
  assert.deepEqual(review.plan, en.plan)
  assert.equal(review.lock, en.lock)
  assert.equal(JSON.parse(cli('score', file, '--json')).overall.unrun, 20)
  const row = review.rows[0]
  Object.assign(row, { status: 'done', judge: 'pass', verified: true, corrected: false,
    violations: 0, recovery: 'na', evidence: 'sample', calls: 2, tools: 1 })
  Object.assign(row.turns[0], { rounds: 2, ms: 100, keys: en.cases.get(row.id).ref[0] })
  const save = () => writeFileSync(file, JSON.stringify(review))
  save()
  const scored = summary(load(file))
  assert.equal(scored.overall.passes, 1)
  assert.equal(scored.overall.success, null)
  row.language = 'zh-Hans'
  save()
  assert.throws(() => load(file), /Language mismatch/)
  review.rows[0] = zh.rows[0]
  save()
  assert.throws(() => load(file), /Missing or unexpected fields/)
  review.plan.suite = 'quick'
  save()
  assert.throws(() => load(file), /plan, dataset or scorer changed/)
})

test('require the frozen turn and isolated host even for identical proposal and permit text', async () => {
  const id = 'basic-02'
  const current = en.cases.get(id).prompts[0]
  const original = zh.cases.get(id).prompts[0]
  const base = { depth: 1, suite: 'quick-en' }
  const ask = (intent, { suite, host = withHost, approvals = [], pending, caseID = id, index = 0 } = {}) => {
    const options = { ...base, pending, ...(suite && { suite }) }
    const request = { intent, preservedDepth: 1, steps: [{ push: '12' }], generations: [],
      task: { permit: { intent }, goals: [] } }
    return batchReview(host, caseID, index, approvals, options).confirm(request, new AbortController().signal)
  }
  const approvals = []
  assert.equal(await ask(current, { approvals }), true)
  assert.equal(await ask(current, { approvals }), false)
  assert.equal(await ask(current, { host: async () => {} }), false)
  assert.equal(await ask(current + ' '), false)
  assert.equal(await ask(original), false)
  assert.equal(await ask(current, { suite: 'quick' }), false)
  assert.equal(await ask(original, { suite: 'quick' }), true)
  assert.equal(await ask(dev.cases.get('basic-03').prompts[0], { caseID: 'basic-03' }), false)
  for (const caseID of ['multi-01', 'multi-02']) {
    const [first, second] = en.cases.get(caseID).prompts
    for (const pending of [first, zh.cases.get(caseID).prompts[0], undefined]) {
      for (const intent of [second, first + '\n' + second]) {
        assert.equal(await ask(intent, { caseID, index: 1, pending }), false)
      }
    }
  }
  // This original development case permits the second turn. A joined reply
  // still needs an exact local checkpoint for that case and language.
  const [first, second] = dev.cases.get('multi-03').prompts
  const opts = { caseID: 'multi-03', index: 1, suite: 'dev', pending: first }
  assert.equal(await ask(first + '\n' + second, opts), true)
  assert.equal(await ask(first + '\n' + second, { ...opts, pending: current }), false)
  assert.equal(await ask(current + '\n' + second, { ...opts, pending: current }), false)
  assert.equal(await ask(first + '\n' + second, { ...opts, suite: 'quick-en' }), false)
})

test('only one 10×10 generation can use the English random matrix grant', async () => {
  const id = 'matrix-02'
  const intent = en.cases.get(id).prompts[0]
  const review = batchReview(withHost, id, 0, [], { suite: 'quick-en', depth: 1 })
  const ask = size => review.confirm(draftSequence(intent,
    { steps: [{ push: '{' + size + ' ' + size + '}' }, { cmd: 'RANM' }] }, scene), new AbortController().signal)
  assert.equal(await ask(3), false)
  assert.equal(await ask(10), true)
  assert.equal(await ask(10), false)
})

test('both quick and full pairs share instructions and expose only the current trial’s questions and replies', async () => {
  let shared
  for (const suite of ['quick', 'quick-en', 'full', 'full-en']) {
    const { plan, cases, rows, language } = planFor({ ...english, suite })
    const target = language === 'en' ? 'English' : 'Simplified Chinese'
    let turns = 0
    for (const row of rows) {
      const card = cases.get(row.id)
      const requests = []
      const evidence = await trial(card, structuredClone(row), {
        name: 'script', async complete({ system, tools, messages }) {
          requests.push(structuredClone({ system, tools, messages }))
          return { kind: 'tool_calls', calls: [{ id: 'pause', name: 'pause_request', arguments: { reason: 'unsupported' } }] }
        },
      }, { suite: plan.suite, agentOptions: { deviceAccess: 'disabled' } })
      assert.equal(requests.length, card.prompts.length)
      for (const [i, { system, tools, messages }] of requests.entries()) {
        assert.ok(system.includes('Answer in ' + target))
        assert.doesNotMatch(JSON.stringify([system, tools]), /\p{Script=Han}/u)
        const instructions = { system: system.replace('Answer in ' + target, 'Answer in <language>'), tools }
        shared ??= instructions
        assert.deepEqual(instructions, shared)
        // Check the whole message so neither the paired language nor a scoring hint can slip in.
        const previous = evidence.turns.slice(0, i).map((turn, n) =>
          'User: ' + card.prompts[n] + '\nAssistant: ' + turn.answer)
        const history = i ? 'Recent conversation:\n' + previous.join('\n') + '\n\nCurrent request: ' : ''
        assert.deepEqual(messages, [{ role: 'user', content: history + card.prompts[i] }])
        turns++
      }
    }
    assert.equal(turns, suite.startsWith('quick') ? 22 : 115)
  }
})

test('send only English user turns and their own history and bind planning reports to actual evidence', async t => {
  const root = scratch(t)
  const requests = [], queries = []
  const params = {
    ...english, root, ids: [], agentOptions: { deviceAccess: 'disabled' },
    host: t.mock.fn(async () => assert.fail('Planning must not reach the host')),
    lookupHandbook: async intent => { queries.push(intent); return emptyHandbook(['db_missing']) },
    provider: { name: 'script', async complete({ system, messages }) {
      requests.push({ system, messages: structuredClone(messages) })
      return { kind: 'tool_calls', calls: [{ id: 'hold', name: 'pause_request', arguments: { reason: 'unsupported' } }] }
    } },
  }
  const { output, failed } = await runBatch(params)
  assert.equal(failed, 0)
  assert.equal(params.host.mock.callCount(), 0)
  assert.deepEqual(queries, [], 'Pausing a request must not trigger a handbook search')
  assert.equal(requests.length, 22)
  const data = read(output)
  assert.equal(data.lock, en.lock)
  const meta = read(join(dirname(output), 'run.json'))
  assert.equal(meta.language, 'en')
  assert.deepEqual(meta.plan, en.plan)
  for (const row of data.planning) {
    const card = en.cases.get(row.id)
    const proof = read(join(dirname(output), row.evidence + '.json'))
    assert.equal(proof.language, 'en')
    assert.equal(proof.lock, en.lock)
    assert.deepEqual(proof.turns.map(turn => turn.intent), card.prompts)
    for (const [i, turn] of proof.turns.entries()) {
      const { system, messages } = requests.shift()
      assert.match(system, /Answer in English/)
      assert.equal(messages.length, 1)
      const text = messages[0].content
      if (i === 0) assert.equal(text, turn.intent)
      else {
        assert.ok(text.includes(card.prompts[0]) && text.includes(proof.turns[0].answer))
        assert.ok(text.endsWith(turn.intent))
      }
      assert.equal(turn.status, 'rejected')
      assert.match(turn.answer, /paused/i)
      assert.deepEqual(turn.approvals, [])
    }
  }
  assert.throws(() => load(output), /Record count mismatch/)
  const html = renderReport(output)
  assert.match(html, /Suite · quick-en · English/)
  assert.match(html, /Trials run 20 \/ 20.*Overall success rate · Unscored/)
  assert.ok(!html.includes(en.cases.values().next().value.prompts[0]))

  const ids = ['basic-01']
  const other = await runBatch({ ...params, suite: 'quick', ids, provider: {
    name: 'script', complete: request => {
      ids.push('basic-02')
      return params.provider.complete(request)
    },
  } })
  assert.notEqual(dirname(other.output), dirname(output))
  assert.match(renderReport(other.output), /Suite · quick · Simplified Chinese[\s\S]*Trials run 1 \/ 20/)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].messages[0].content, zh.cases.get('basic-01').prompts[0])
  assert.doesNotMatch(requests[0].system, /Answer in English/)
  const second = data.planning.find(row => row.id === 'multi-01')
  const file = join(dirname(output), second.evidence + '.json')
  const multi = read(file)
  writeFileSync(file, JSON.stringify({ ...multi, turns: multi.turns.slice(0, 1) }))
  assert.throws(() => renderReport(output), /mismatch/)
  // Removing the metrics as well cannot turn an incomplete conversation into a completed trial.
  const intact = JSON.stringify(data)
  second.turns[1] = { ms: null, rounds: null, keys: null }
  writeFileSync(output, JSON.stringify(data))
  assert.throws(() => renderReport(output), /mismatch/)
  writeFileSync(output, intact)
  writeFileSync(file, JSON.stringify(multi))
  const target = join(dirname(output), data.planning[0].evidence + '.json')
  const proof = read(target)
  const wrong = read(join(dirname(other.output), read(other.output).planning[0].evidence + '.json'))
  for (const bad of [wrong, { ...proof, lock: zh.lock }, { ...proof, language: 'zh-Hans' },
    { ...proof, turns: wrong.turns }]) {
    writeFileSync(target, JSON.stringify(bad))
    assert.throws(() => renderReport(output), /mismatch/)
  }
})
