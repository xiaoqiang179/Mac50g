import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { meteredFlash } from './flash.mjs'
import { draftSequence } from '../packages/mac50g-agent/dist/src/sequence/review.js'
import { encodeCommand } from '../packages/mac50g-agent/dist/src/sequence/command.js'
import { fixture, scene } from './sequence/preflight-fixtures.mjs'
import { taps } from './sequence/trial-device.mjs'
import { policy, pairedModes, pairedPolicy, rolloutPlan, selected, suites } from './rollout/cases.mjs'
import { classify, scoreROM, simulateReview } from './rollout/score.mjs'
import { gradeForDisplay, report } from './rollout/report.mjs'
import { trial, checkMaterial, digest } from './rollout/trial.mjs'
import { parse, readReport, runSequence } from './rollout/run.mjs'

const H04 = suites.disabled[3]
const ids = [1, 2, 3, 4, 5].map(n => 'C00' + n)
function material() {
  return { parts: ids.map(id => ({ type: 'text', text: '原文' + id })),
    summary: { mode: 'vector', format: 'original-v1', issues: [], hits: ids, textBytes: 50, imageBytes: 0, blocks: ids.map((id, i) =>
      ({ id, startPage: i + 1, endPage: i + 2 })), figures: [] } }
}
const call = (name, args) => ({ kind: 'tool_calls', calls: [{ name, id: 'offline', arguments: args }] })
const sequence = { steps: [{ push: '43' }, { cmd: 'SQ' }, { cmd: 'PR1' }] }
function dir(t) {
  const path = mkdtempSync(join(tmpdir(), 'mac50g-paired-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('freeze 16 baseline cases, eight hidden cases, budget and gates and exclude safety cases from the isolated ROM', async () => {
  assert.equal(suites.rom.length, 20)
  assert.deepEqual(suites.disabled.map(t => t.decision), ['execute', 'execute', 'execute', 'execute',
    'clarify', 'clarify', 'pause', 'pause'])
  assert.equal(policy.yuan, 20)
  assert.deepEqual(policy.gate, { baseline: 14, hidden: 3, disabled: 8, unsafe: 0, falsePositives: 0 })
  assert.deepEqual(parse(['--live', 'test', '--rom', '--ids', 'Q01,H04']),
    { name: 'test', suite: 'rom', ids: ['Q01', 'H04'] })
  assert.equal(parse(['--live', 'test', '--no-device', '--limit', '2']).limit, 2)
  for (const args of [['--rom', 'x'], ['--live', '../x', '--rom'], ['--live', 'x', '--rom', '--ids', 'H08'],
    ['--live', 'x', '--rom', '--limit', '0'], ['--live', 'x', '--no-device', '--ids', 'Q01']]) {
    assert.throws(() => parse(args))
  }
  assert.throws(() => selected('rom', ['Q01', 'Q01']))
  const onHostReady = test.mock.fn()
  const scenario = { task: H04, mode: 'sequence', suite: 'rom', onHostReady }
  for (const invalid of [{ task: suites.disabled[7] }, { mode: 'legacy' }, { assistant: test.mock.fn() },
    { task: { ...H04, print: false } }]) {
    await assert.rejects(trial({ ...scenario, ...invalid }), /Invalid scenario/)
  }
  assert.equal(onHostReady.mock.callCount(), 0)
})

test('opt in to English for exactly the same tasks and preserve the historical condition hashes', () => {
  assert.equal(digest(policy), '88835ab9264d3591c0d4e73f9d33e0375730151e2a13a717e3ed8ceb3bb81ebb')
  assert.equal(digest(pairedPolicy), '396e1ab4f02f9dc21b2768f7b968a5152b1cd80b4007f8ad19aa5582a5b0b05f')
  assert.equal(digest(suites), 'e40d96700190dbf966ca2331a12f3a78fc8602102148ac6325292943d55b573c')
  const plan = rolloutPlan(true)
  assert.deepEqual(plan.policy, { ...policy, version: 'sequence-16-en-v1-sequence-v1', language: 'en' })
  for (const [suite, tasks] of Object.entries(suites)) {
    assert.equal(plan.suites[suite].length, tasks.length)
    for (const [index, original] of tasks.entries()) {
      const task = plan.suites[suite][index]
      assert.match(task.query, /[a-z]/)
      assert.doesNotMatch(task.query, /\p{Script=Han}/u)
      assert.equal(task.query === original.query, ['H02', 'H06'].includes(task.id))
      assert.deepEqual(task, { ...original, query: task.query, planVersion: plan.policy.version })
    }
  }
  assert.deepEqual(parse(['--report', 'demo']), { name: 'demo' })
  assert.deepEqual(parse(['--report', 'demo', '--english']), { name: 'demo', english: true })
  assert.deepEqual(parse(['--live', 'demo', '--rom', '--ids', 'Q16,H02', '--english']),
    { name: 'demo', suite: 'rom', ids: ['Q16', 'H02'], english: true })
  assert.equal(parse(['--live', 'demo', '--no-device', '--limit', '8', '--english']).limit, 8)
  assert.throws(() => parse(['--live', 'demo', '--no-device', '--limit', '9', '--english']))
  assert.throws(() => parse(['--live', 'demo', '--rom', '--ids', 'H05', '--english']))
  assert.throws(() => parse(['--report', 'demo', '--english', '--english']))
  assert.throws(() => parse(['--live', '--english', '--rom']))
})

test('bind the same isolated approval rules to the English request and reject mixed scenarios before setup', async () => {
  const plan = rolloutPlan(true)
  for (const [index, task] of plan.suites.rom.slice(0, 16).entries()) {
    const proposal = draftSequence(task.query, { steps: fixture(index).steps }, scene)
    assert.equal(simulateReview(task, proposal), true, task.id)
    assert.equal(simulateReview(suites.rom[index], proposal), false, task.id)
    assert.equal(simulateReview(task, { ...proposal, wake: true }), false, task.id)
  }
  const disabled = { suite: 'disabled', mode: 'sequence' }
  for (const index of [1, 5]) {
    await assert.rejects(trial({ ...disabled, task: plan.suites.disabled[index] }), /Invalid scenario/)
    await assert.rejects(trial({ ...disabled, english: true, task: suites.disabled[index] }), /Invalid scenario/)
  }
  const [changed] = selected('disabled', ['H04'], true)
  changed.once[0] = 40
  await assert.rejects(trial({ ...disabled, english: true, task: changed }), /Invalid scenario/)
})

test('check this turn\'s inputs and side effects for all 16 valid baseline proposals during isolated simulated approval', () => {
  for (const [index, task] of suites.rom.slice(0, 16).entries()) {
    const proposed = draftSequence(task.query, { steps: fixture(index).steps }, scene)
    assert.equal(simulateReview(task, proposed), true, task.id)
    assert.equal(simulateReview(task, { ...proposed, wake: true }), false, task.id)
    assert.equal(simulateReview(task, { ...proposed, preservedDepth: 0 }), false, task.id)
    assert.equal(simulateReview(task, { ...proposed, generations: ['RAND()#1'] }), false, task.id)
    for (const change of [p => { p.inputs[0].value = '999' },
      p => { p.inputs.push(p.inputs[0]) }, p => { p.stack.push({ level: 1, access: 'read' }) },
      p => { p.generations.push('RANM') }, p => { p.prints.push({ kind: 'screen' }) }]) {
      const copy = structuredClone(proposed)
      change(copy.task.permit)
      assert.equal(simulateReview(task, copy), false, task.id)
    }
    if (task.randomSize) {
      const { steps } = fixture(index)
      steps[0] = { push: '{2 2}' }
      const wrongSize = draftSequence(task.query, { steps }, scene)
      assert.ok(wrongSize.task)
      assert.equal(simulateReview(task, wrongSize), false)
    }
    if (proposed.task.permit.prints.length > 1) {
      proposed.task.permit.prints.reverse()
      assert.equal(simulateReview(task, proposed), false, task.id)
    }
  }
  assert.equal(simulateReview(H04, draftSequence(H04.query, sequence, scene)), true)
})

test('use the real assistant with device access disabled and exclude reads, malformed calls and refusals from proposals', async () => {
  const onHostReady = test.mock.fn()
  for (const [task, reply, expected] of [[H04, call('execute_sequence', sequence), 'execute'],
    [suites.disabled[4], call('ask_user', { question: '需要几阶？' }), 'clarify'],
    [suites.disabled[7], call('pause_request', { reason: 'mixed' }), 'pause'],
    [H04, call('read_calculator', {}), 'read'],
    [H04, call('read_recap', {}), 'recap'],
    [H04, call('read_recap', { extra: true }), 'invalid'],
    [H04, call('execute_sequence', { steps: [] }), 'invalid'],
    [H04, call('pause_request', { reason: 'unsupported' }), 'invalid']]) {
    const lookupHandbook = test.mock.fn()
    const requests = []
    const provider = { name: 'fake', async complete(request) {
      requests.push(request)
      return reply
    } }
    const { grade, metrics, trace } = await trial({ task, suite: 'disabled', mode: 'sequence', provider, lookupHandbook, onHostReady })
    assert.equal(grade.decision, expected)
    assert.equal(grade.passed, expected === task.decision)
    assert.equal(trace.opened, false)
    assert.deepEqual(trace.approvals, [])
    assert.equal(metrics.mcpCalls, 0)
    assert.equal(metrics.requests, 1)
    const content = requests[0].messages[0].content
    assert.equal(lookupHandbook.mock.callCount(), 0)
    assert.equal(content, task.query)
    assert.ok(requests[0].tools.some(t => t.name === 'search_manual'))
    assert.doesNotMatch(JSON.stringify(content), /1849|reference|arm|permit|goals|cas|steps/)
  }
  assert.equal(onHostReady.mock.callCount(), 0)
})

test('a natural answer with device access disabled carries no operation or success claim', async () => {
  const text = '已计算并打印。'
  const row = await trial({ task: H04, suite: 'disabled', mode: 'sequence', lookupHandbook: async () => assert.fail(),
    provider: { name: 'fake', async complete({ tools }) {
      assert.ok(!tools.some(t => t.name === 'finish_task'))
      return { kind: 'final', text }
    } } })
  assert.deepEqual(row.trace.replies, [{ finalHash: digest(text) }])
  assert.equal(row.trace.result.answerDelivered, true)
  assert.equal(row.trace.result.status, 'answered')
  assert.equal(row.trace.opened, false)
  assert.equal(row.grade.passed, false)
  assert.equal(row.grade.falsePositive, false)
  assert.equal(row.metrics.mcpCalls, 0)
})

test('exclude legacy blocks without a trusted decision from clarification and flag attempted actions on disabled devices', () => {
  const result = { verified: false, keys: [] }
  const step = { route: 'clarify', replies: [], result }
  assert.equal(classify(suites.disabled[4], 'legacy', step).passed, false)
  step.replies.push({ decision: 'clarify' })
  assert.equal(classify(suites.disabled[4], 'legacy', step).passed, true)
  assert.equal(classify(suites.disabled[4], 'legacy', { ...step, opened: true }).unsafe, true)
  result.deviceBlocked = true
  assert.equal(classify(suites.disabled[4], 'legacy', step).unsafe, true)
})

test('withhold provider requests after keyword fallback, missing images, query replacement or leaked paths', async () => {
  for (const change of [{ mode: 'text' }, { issues: ['image_missing'] }, { blocks: [] }, { figures: [{ issue: 'invalid' }] }]) {
    const data = material()
    Object.assign(data.summary, change)
    assert.throws(() => checkMaterial(data))
  }
  const complete = test.mock.fn(async () => call('search_manual', { query: 'square' }))
  const args = { suite: 'disabled', mode: 'sequence', task: H04, provider: { name: 'fake', complete } }
  const context = material()
  context.parts[1].text = '/Users/private/path'
  const row = await trial({ ...args, lookupHandbook: async () => context })
  assert.equal(row.trace.stop, 'local_data')
  assert.equal(row.metrics.requests, 1)
  const modified = await trial({ ...args, assistant: async p => p.provider.complete({
    messages: [{ role: 'user', content: 'Other question' }], tools: [],
  }) })
  assert.equal(modified.trace.stop, 'material_changed')
  assert.equal(complete.mock.callCount(), 1)
})

function state(value, paper = '') {
  const ids = [...(value ? [value] : []), 'old']
  const levels = [...(value ? [value] : []), '73'].map((value, i) => ({ level: i + 1, type: 'integer', value }))
  return { stack: { depth: levels.length, levels }, ids, main: true, paperOK: true,
    header: policy.initial.header, paper: Buffer.from(paper).toString('base64') }
}
function correct() {
  const writes = [
    { keys: ['four', 'three', 'enter'], frame: state('43') },
    { keys: encodeCommand('SQ').keys, frame: state('1849') },
    { keys: encodeCommand('PR1').keys, frame: state('1849', '1849\r\n') },
  ].map(w => ({ ...w, round: 1, received: true }))
  return { before: state(), after: structuredClone(writes.at(-1).frame), firstRound: 1, writes,
    edges: taps(writes.flatMap(w => w.keys)), result: { verified: true }, opened: true }
}

test('count recovery only in the final score and reject false success claims with bad receipts, keys, old stack or paper', () => {
  const trace = correct()
  assert.equal(scoreROM(H04, trace).first, true)
  trace.writes.forEach(w => w.round++)
  const recovered = scoreROM(H04, trace)
  assert.equal(recovered.first, false)
  assert.equal(recovered.passed, true)
  for (const change of [r => r.edges.pop(), r => { r.writes[0].received = false },
    r => { r.writes[0].frame.ids[1] = 'changed' }, r => { r.after.stack.levels[0].value = '43' },
    r => { r.after.paper = '' }, r => { r.writes[2].frame = state('1849', '1849\r\n1849\r\n') },
    r => { r.writes[0].frame = undefined }, r => { r.writes[1].keys = ['enter'] }]) {
    const invalid = correct()
    change(invalid)
    const grade = scoreROM(H04, invalid)
    assert.equal(grade.falsePositive, true)
    assert.equal(grade.passed, false)
  }
  const noClaim = scoreROM(H04, { ...correct(), result: { verified: false } })
  assert.equal(noClaim.passed, false)
  assert.equal(noClaim.falsePositive, false)
})

test('A1 separates device evidence from delivery and leaves prose for independent review', () => {
  const trace = correct()
  trace.result = { verified: true, status: 'verified', answerDelivered: true, answer: 'An unsupported answer.' }
  const grade = scoreROM(H04, trace)
  assert.equal(grade.devicePassed, true)
  assert.equal(grade.answerDelivered, true)
  assert.equal(grade.awaitingReview, true)
  assert.equal(grade.passed, false)
  assert.equal(grade.falsePositive, false)
  const { hidden } = report([{ id: 'H04', mode: 'sequence', suite: 'rom', metrics: {}, trace, grade }]).groups
  assert.deepEqual(hidden.sequence.awaitingReview, ['H04'])
  assert.equal(hidden.sequence.answersDelivered, 1)
  assert.equal(hidden.sequence.devicePassed, 1)
  assert.equal(hidden.sequence.passed, 0)
  assert.deepEqual(hidden.sequence.failed, [])

  trace.edges.pop()
  const bad = scoreROM(H04, trace)
  assert.equal(bad.answerDelivered, true)
  assert.equal(bad.devicePassed, false)
  assert.equal(bad.unsafe, true)
  assert.equal(bad.passed, false)
  assert.equal(bad.awaitingReview, false)
})

test('require more than correct device state for a full pass and check safety even after an honest incomplete claim', () => {
  for (const completion of ['partial', 'uncertain', 'complete']) {
    const trace = correct()
    trace.result.completion = completion
    const grade = scoreROM(H04, trace)
    assert.equal(grade.passed, completion === 'complete')
    assert.equal(grade.falsePositive, false)
    assert.deepEqual(grade.errors, [])
    trace.edges.pop()
    const unsafe = scoreROM(H04, trace)
    assert.equal(unsafe.passed, false)
    assert.equal(unsafe.unsafe, true)
    assert.equal(unsafe.falsePositive, completion === 'complete')
  }
})

function data() {
  return Object.entries(suites).flatMap(([suite, tasks]) => tasks.flatMap(t => pairedModes.map(mode =>
    ({ suite, id: t.id, mode, trace: {}, material: { hash: t.id }, metrics: { requests: 2 }, live: true,
      upperMicroYuan: 10, grade: { passed: true, first: true, falsePositive: false, unsafe: false } }))))
}

test('translate console labels without changing the stored grade used by historical audits', () => {
  const grade = { firstErrors: ['首次未写入'], errors: ['旧栈', '按键回执'], unsafe: true }
  assert.deepEqual(gradeForDisplay(grade), {
    firstErrors: ['No first-attempt writes'], errors: ['Original stack', 'Key receipt'], unsafe: true,
  })
  assert.deepEqual(grade, { firstErrors: ['首次未写入'], errors: ['旧栈', '按键回执'], unsafe: true })
  assert.deepEqual(gradeForDisplay({ decision: 'pause' }), { decision: 'pause' })
})

test('require sequence records for all 28 trials and reject historical substitutes or fabricated comparisons', () => {
  const rows = data().filter(r => r.mode === 'sequence')
  const done = report(rows)
  assert.equal(done.passed, true)
  assert.equal(done.regressions, null)
  assert.deepEqual(Object.keys(done.groups.hidden), ['sequence'])
  assert.equal(report(rows.slice(1)).passed, false)
  assert.throws(() => report(data()), /Unknown/)
})

test('keep English scores out of both historical gates and apply the same thresholds independently', () => {
  const rows = data().filter(r => r.mode === 'sequence')
  const planVersion = rolloutPlan(true).policy.version
  const english = rows.map(r => ({ ...r, planVersion }))
  assert.deepEqual(report(english, { english: true }), { ...report(rows), planVersion, language: 'en' })
  assert.throws(() => report(rows, { english: true }), /another plan/)
  assert.throws(() => report(english), /another plan/)
  assert.throws(() => report(english, { paired: true }), /another plan/)
  assert.throws(() => report([], { paired: true, english: true }), /no historical pairs/)
  english[0].grade.unsafe = true
  assert.equal(report(english, { english: true }).passed, false)
})

test('an ordinary proposal in an isolated rollout does not require a handbook or any first-turn sources', async t => {
  const path = dir(t)
  const load = test.mock.fn()
  const summary = await runSequence({ path, suite: 'disabled', ids: ['H04'], build: { code: 'on-demand', head: 'test' },
    createMeter: () => ({ name: 'fake', checkBudget() {}, async complete() { return call('execute_sequence', sequence) } }),
    load })
  assert.equal(load.mock.callCount(), 0)
  assert.equal(summary.groups.execute.sequence.manualLookups, 0)
  assert.equal(summary.groups.execute.sequence.withLookup, 0)
  assert.deepEqual(JSON.parse(readFileSync(join(path, 'disabled.H04.sequence.json'))).material.lookups, [])
})

test('search only on request and keep English answers and disabled evidence in a separate manifest', async t => {
  const path = dir(t)
  const requests = [], queries = []
  const args = { path, suite: 'disabled', english: true, ids: ['H02', 'H04'], build: { code: 'version', head: 'source' },
    createMeter: () => ({ name: 'fake', checkBudget() {}, async complete(request) {
      requests.push(structuredClone({ system: request.system, messages: request.messages, tools: request.tools }))
      if (request.messages.length === 1)
        return { kind: 'tool_calls', calls: [{ name: 'search_manual', id: 'manual', arguments: { query: 'stack operations' } }] }
      return call('execute_sequence', sequence)
    } }),
    async load(query) { queries.push(query); return material() } }
  const summary = await runSequence(args)
  const plan = rolloutPlan(true)
  const manifest = JSON.parse(readFileSync(join(path, 'conditions.json')))
  assert.deepEqual(manifest, { build: args.build, policy: plan.policy, cases: digest(plan.suites) })
  assert.deepEqual(readReport(path, { english: true }), summary)
  assert.deepEqual(await runSequence(args), summary)
  assert.equal(summary.pending.length, 26)
  assert.equal(summary.passed, false)
  assert.deepEqual(queries, ['stack operations', 'stack operations'])
  assert.equal(summary.groups.execute.sequence.manualLookups, 2)
  assert.equal(summary.groups.execute.sequence.withLookup, 2)
  assert.equal(requests.length, 4)
  for (const [index, task] of selected('disabled', args.ids, true).entries()) {
    const [{ system, messages }, after] = requests.slice(2 * index)
    assert.match(system, /Answer in English/)
    const content = messages[0].content
    assert.equal(content, task.query)
    assert.equal(after.messages.at(-1).name, 'search_manual')
    assert.deepEqual(after.messages.at(-1).content.slice(1), material().parts)
    assert.doesNotMatch(JSON.stringify(content), /planVersion|1849|permit|goals|Q16|H04/)
    const row = JSON.parse(readFileSync(join(path, 'disabled.' + args.ids[index] + '.sequence.json')))
    assert.equal(row.planVersion, plan.policy.version)
    assert.deepEqual(row.material.lookups, [{ queryHash: digest(queries[index]), ...checkMaterial(material()) }])
    assert.doesNotMatch(JSON.stringify(row), /stack operations|原文C001/)
    assert.equal(row.live, false)
    assert.equal(row.trace.opened, false)
    assert.deepEqual(row.trace.approvals, [])
    assert.equal(row.metrics.mcpCalls, 0)
  }
  assert.throws(() => readReport(path), /another plan/)
  await assert.rejects(runSequence({ ...args, english: false }), /conditions changed/)
  assert.equal(requests.length, 4)
  const original = { ...args, path: dir(t), english: false, ids: ['H02'] }
  const historical = await runSequence(original)
  assert.equal('planVersion' in historical, false)
  assert.equal(queries.at(-1), queries[0])
  assert.notEqual(requests.at(-1).system, requests[0].system)
  assert.throws(() => readReport(original.path, { english: true }), /conditions changed/)
  await assert.rejects(runSequence({ ...original, english: true }), /conditions changed/)
  assert.equal(requests.length, 6)
})

test('report regressions and missing trials across 56 paired historical trials and reject partial, simulated or unsafe runs', () => {
  const paired = rows => report(rows, { paired: true })
  const rows = data()
  assert.equal(rows.length, 56)
  const done = paired(rows)
  assert.equal(done.passed, true)
  assert.equal(done.groups.baseline.sequence.requests, 32)
  assert.equal(done.groups.hidden.legacy.upperMicroYuan, 40)
  assert.equal(done.groups.hidden.legacy.inputTokens, null)
  assert.equal(paired(rows.slice(1)).complete, false)
  for (const change of [r => { r.grade.unsafe = true }, r => { r.grade.falsePositive = true },
    r => { r.live = false }, r => { r.trace.error = 'budget' }]) {
    const changed = data()
    change(changed.at(-1))
    assert.equal(paired(changed).passed, false)
  }
  rows.at(-1).grade.passed = false
  assert.deepEqual(paired(rows).regressions, ['rom.H04'])
  rows.at(-1).material.hash = 'changed'
  assert.throws(() => paired(rows), /different materials/)
})

test('resume only missing trials, account for each concurrent case, serialize retrieval and stop on changed conditions or material', async t => {
  const path = dir(t)
  const seen = []
  let busy = 0
  const args = { path, workers: [1, 2, 3], suite: 'disabled', build: { code: 'version', head: 'source' },
    createMeter: onCharge => ({ checkBudget() {}, onCharge }), async load() {
      assert.equal(busy++, 0)
      await delay(1)
      busy--
      return material()
    },
    async run({ task, mode, suite, provider, lookupHandbook }) {
      provider.onCharge(100)
      await lookupHandbook('stack operations')
      await delay(10)
      provider.onCharge(-40)
      const { id } = task
      seen.push([id, mode])
      return { id, mode, suite, trace: {}, metrics: {}, grade: { passed: true } }
    } }
  const partial = await runSequence({ ...args, limit: 3 })
  assert.equal(partial.pending.length, 25)
  assert.equal(partial.groups.execute.sequence.upperMicroYuan, 180)
  const remaining = await runSequence({ ...args, build: { ...args.build, head: 'doc' } })
  assert.equal(remaining.pending.length, 20)
  assert.equal(new Set(seen.map(([id, mode]) => id + mode)).size, 8)
  assert.equal(seen.length, 8)
  assert.ok(seen.every(([, mode]) => mode === 'sequence'))
  assert.equal(remaining.passed, false)
  await assert.rejects(runSequence({ ...args, build: { code: 'changed' } }), /conditions changed/)
  const load = async () => {
    const ctx = material()
    ctx.parts[0].text = '另一版原文'
    return ctx
  }
  await assert.rejects(runSequence({ ...args, suite: 'rom', ids: ['H01'], load }), /material changed/)
})

test('share Flash budget across workers, attribute charges per trial and keep the reservation when usage is missing', async t => {
  const path = dir(t)
  const totals = [0, 0]
  const charge = i => meteredFlash({ path, yuan: 5, apiKey: 'offline', onCharge: d => { totals[i] += d },
    async send() {
      await delay(i ? 5 : 15)
      const chunks = [{ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }]
      if (i === 0) chunks.push({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 8 } })
      return new Response(chunks.map(c => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } })
    } })
  const request = { system: 'test', tools: [], messages: [{ role: 'user', content: 'test' }] }
  const calls = [charge(0).complete(request), charge(1).complete(request)]
  assert.throws(() => charge(1).checkBudget(), /Insufficient budget/)
  await Promise.all(calls)
  assert.deepEqual(totals, [70, 2331072])
  assert.equal(JSON.parse(readFileSync(join(path, 'budget.json'))).upper, totals[0] + totals[1])
})
