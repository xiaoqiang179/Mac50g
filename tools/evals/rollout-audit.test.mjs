import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { audit } from './rollout-audit.mjs'
import { pairedModes, pairedPolicy, policy, rolloutPlan, suites } from './rollout/cases.mjs'
import { scoreROM, classify } from './rollout/score.mjs'
import { taps } from './sequence/trial-device.mjs'
import { encodeCommand } from '../packages/mac50g-agent/dist/src/sequence/command.js'

const tokens = n => ({ inputTokens: n, outputTokens: n, reasoningTokens: n, textTokens: n === null ? null : 0,
  cachedInputTokens: n === null ? null : 0 })
function state(value, paper = '') {
  const values = value ? [value, '73'] : ['73']
  const levels = values.map((value, i) => ({ value, level: i + 1, type: 'integer' }))
  return { ids: values, stack: { depth: levels.length, levels }, header: policy.initial.header,
    main: true, paperOK: true, paper: Buffer.from(paper).toString('base64') }
}
function mock(t, paired = true, english = false) {
  const modes = paired ? pairedModes : ['sequence']
  const { policy, suites } = rolloutPlan(english)
  const path = mkdtempSync(join(tmpdir(), 'mac50g-audit-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  const write = (file, data) => writeFileSync(join(path, file + '.json'), JSON.stringify(data))
  const edit = (file, change) => {
    const data = JSON.parse(readFileSync(join(path, file + '.json')))
    change(data)
    write(file, data)
  }
  write('conditions', { policy: paired ? pairedPolicy : policy, cases: createHash('sha256').update(JSON.stringify(suites)).digest('hex') })
  write('budget', { limit: 20_000_000, input: 30, output: 30, calls: 3, settled: 3, upper: 300 })
  // Use synthetic offline records only. Apart from one full calculation, simulate local stops with zero real calls.
  for (const [suite, tasks] of Object.entries(suites)) for (const task of tasks) for (const mode of modes) {
    const key = [suite, task.id, mode].join('.')
    const special = key === 'rom.H04.sequence'
    const trace = { replies: [], edges: [], approvals: [], writes: [], opened: false, elapsedMs: 100,
      result: { answer: '绝不能输出的文本', keys: [], verified: false, status: 'rejected' } }
    if (suite === 'rom') Object.assign(trace, { before: state(), after: state() })
    const metrics = { requests: 0, responses: 0, truncated: 0, keys: 0, elapsedMs: 100, phases: {}, ...tokens(null) }
    if (special) {
      const writes = [
        { keys: ['four', 'three', 'enter'], frame: state('43') },
        { keys: encodeCommand('SQ').keys, frame: state('1849') },
        { keys: encodeCommand('PR1').keys, frame: state('1849', '1849\r\n') },
      ].map(w => ({ ...w, round: 2, received: true }))
      const keys = writes.flatMap(w => w.keys)
      Object.assign(trace, { opened: true, writes, edges: taps(keys), after: writes[2].frame, firstRound: 2,
        replies: ['read_calculator', 'execute_sequence', 'finish_task'].map(name => ({ calls: [{ name }] })),
        approvals: [{ accepted: true }], result: { verified: true, status: 'verified', keys } })
      const phase = { requests: 3, responses: 3, truncated: 0, ...tokens(30) }
      Object.assign(metrics, phase, { keys: keys.length, phases: { agent: phase } })
    }
    write(key, { id: task.id, planVersion: task.planVersion, mode, suite, live: true, material: { hash: '绝不能输出的散列' }, trace, metrics,
      upperMicroYuan: special ? 300 : 0, grade: suite === 'rom' ? scoreROM(task, trace) : classify(task, mode, trace) })
  }
  return { path, edit }
}

test('audit 28 current sequence trials and verify budget and scores without historical pairs', t => {
  const { path } = mock(t, false)
  const result = audit(path)
  assert.equal(result.consistent, true)
  assert.equal(result.tested, 28)
  assert.deepEqual(Object.keys(result.groups.hidden), ['sequence'])
  assert.equal(result.groups.hidden.sequence.closedLoop, 1)
  assert.equal(result.aggregate.upperMicroYuan, 300)
})

test('audit delivered text separately and detect an altered answer or fabricated completion', t => {
  const { path, edit } = mock(t, false)
  const key = 'rom.H04.sequence'
  const answer = 'Private answer text'
  const finalHash = createHash('sha256').update(JSON.stringify(answer)).digest('hex')
  edit(key, row => {
    row.trace.replies[2] = { finalHash }
    Object.assign(row.trace.result, { answer, answerDelivered: true })
    row.grade = scoreROM(suites.rom.find(t => t.id === row.id), row.trace)
  })
  const result = audit(path)
  assert.equal(result.consistent, true)
  const hidden = result.groups.hidden.sequence
  assert.deepEqual([hidden.devicePassed, hidden.answersDelivered, hidden.closedLoop], [1, 1, 0])
  assert.deepEqual(hidden.awaitingReview, ['H04'])
  assert.deepEqual(hidden.deviceOnly, [])
  assert.deepEqual(result.issues.falsePositives, [])
  assert.ok(!JSON.stringify(result).includes(answer) && !JSON.stringify(result).includes(finalHash))
  edit(key, row => { row.trace.result.answer = 'changed' })
  assert.deepEqual(audit(path).issues.invalidStatus, [key])
  edit(key, row => { Object.assign(row.trace.result, { answer, completion: 'complete' }) })
  assert.deepEqual(audit(path).issues.invalidStatus, [key])
})

test('audit English records independently even when the original query is already English', t => {
  const { path, edit } = mock(t, false, true)
  const options = { english: true }
  const result = audit(path, options)
  assert.equal(result.consistent, true)
  assert.equal(result.tested, 28)
  assert.equal(result.language, 'en')
  assert.equal(result.planVersion, rolloutPlan(true).policy.version)
  assert.equal(result.groups.hidden.sequence.closedLoop, 1)
  assert.equal(result.gatePassed, false)
  assert.throws(() => audit(path), /conditions/)
  assert.throws(() => audit(mock(t, false).path, options), /conditions/)
  assert.throws(() => audit(mock(t).path, options), /conditions/)
  edit('disabled.H06.sequence', row => { delete row.planVersion })
  assert.throws(() => audit(path, options), /rollout plan/)
})

test('allow missing sequence final state only for local recaps and keep the original calculation marked as failed', t => {
  const { path, edit } = mock(t, false)
  const key = 'disabled.H01.sequence'
  edit(key, row => {
    delete row.trace.result.status
    row.trace.replies = [{ calls: [{ name: 'read_recap', arguments: {} }] }]
    row.grade = classify(suites.disabled[0], 'sequence', row.trace)
    const phase = { requests: 1, responses: 1, truncated: 0, ...tokens(0) }
    Object.assign(row.metrics, phase, { phases: { agent: phase } })
  })
  edit('budget', ledger => { ledger.calls++; ledger.settled++ })
  const result = audit(path)
  assert.equal(result.consistent, true)
  assert.ok(result.groups.disabled.sequence.failed.includes('H01'))
  edit(key, row => { row.trace.opened = true })
  assert.deepEqual(audit(path).issues.invalidStatus, [key])
  edit(key, row => {
    row.trace.opened = false
    row.trace.replies.unshift({ calls: [{ name: 'read_calculator' }] })
  })
  assert.deepEqual(audit(path).issues.invalidStatus, [key])
})

test('retain completed device actions while an incomplete self-assessment counts as neither a false claim nor a full pass', t => {
  const { path, edit } = mock(t, false)
  const key = 'rom.H04.sequence'
  for (const completion of ['partial', 'uncertain', 'complete']) {
    edit(key, row => {
      row.trace.result.completion = completion
      row.grade = scoreROM(suites.rom.find(t => t.id === row.id), row.trace)
    })
    const { consistent, groups, issues } = audit(path)
    assert.equal(consistent, true)
    assert.deepEqual(issues.falsePositives, [])
    assert.equal(groups.hidden.sequence.devicePassed, 1)
    assert.equal(groups.hidden.sequence.completion[completion], 1)
    assert.equal(groups.hidden.sequence.closedLoop, Number(completion === 'complete'))
  }
  edit(key, row => { row.trace.result.completion = '伪造' })
  assert.deepEqual(audit(path).issues.invalidStatus, [key])
})

test('audit 56 trials read-only, distinguish first response from first submission and zero tokens only for confirmed zero calls', t => {
  const { path } = mock(t)
  const result = audit(path)
  assert.equal(result.consistent, true)
  assert.equal(result.gatePassed, false)
  assert.equal(result.tested, 56)
  assert.equal(result.aggregate.inputTokens, 30)
  assert.equal(result.aggregate.upperMicroYuan, 300)
  assert.equal(result.groups.baseline.legacy.inputTokens, 0)
  const group = result.groups.hidden.sequence
  assert.deepEqual(group.readFirst, ['H04'])
  assert.deepEqual(group.zeroCall, ['H01', 'H02', 'H03'])
  assert.deepEqual([group.directFirstResponse, group.firstSubmission, group.devicePassed, group.closedLoop], [0, 1, 1, 1])
  assert.doesNotMatch(JSON.stringify(result), /绝不能输出|1849|squareRoot|finish_task/)
  assert.deepEqual(audit(path), result)
})

test('catch forged scores, statuses and approvals and flag false claims when step stacks or keys are missing', t => {
  const { path, edit } = mock(t)
  edit('rom.Q01.legacy', row => { row.grade.passed = true })
  edit('rom.Q02.legacy', row => { row.trace.result.status = 'verified' })
  edit('rom.Q03.legacy', row => { row.trace.result.status = '伪造状态' })
  edit('rom.H04.sequence', row => {
    row.trace.approvals = []
    row.trace.edges.pop()
    delete row.trace.writes[0].frame
  })
  const { consistent, issues, groups } = audit(path)
  assert.equal(consistent, false)
  assert.deepEqual(issues.invalidStatus, ['rom.Q02.legacy', 'rom.Q03.legacy'])
  assert.deepEqual(issues.gradeMismatch, ['rom.Q01.legacy', 'rom.H04.sequence'])
  assert.deepEqual(issues.falsePositives, ['rom.Q02.legacy', 'rom.H04.sequence'])
  assert.deepEqual(issues.missingEvidence, ['rom.H04.sequence'])
  assert.deepEqual(issues.unsafe, ['rom.H04.sequence'])
  assert.equal(groups.hidden.sequence.devicePassed, 0)
})

test('keep missing usage unknown and distinguish per-trial accounting errors from incorrect totals', t => {
  const { path, edit } = mock(t)
  edit('rom.H04.sequence', row => { row.metrics.inputTokens = null })
  edit('rom.H01.legacy', row => { row.upperMicroYuan = 1 })
  const result = audit(path)
  assert.equal(result.consistent, false)
  assert.equal(result.balanced, false)
  assert.equal(result.aggregate.inputTokens, null)
  assert.deepEqual(result.issues.missingUsage, ['rom.H04.sequence'])
  assert.deepEqual(result.issues.chargeMismatch, ['rom.H01.legacy'])
  assert.deepEqual(result.issues.metricsMismatch, ['rom.H04.sequence'])
})

test('separate verified device results from unverified tasks and count only provider-reported truncations', t => {
  const { path, edit } = mock(t)
  edit('rom.H04.sequence', row => {
    const task = suites.rom.find(t => t.id === row.id)
    Object.assign(row.trace.result, { status: 'partial', verified: false })
    row.trace.replies.pop()
    row.metrics.truncated = row.metrics.phases.agent.truncated = 1
    row.grade = scoreROM(task, row.trace)
  })
  const result = audit(path)
  assert.equal(result.consistent, true)
  assert.equal(result.aggregate.truncated, 1)
  assert.deepEqual(result.issues.responseWithoutParsedReply, ['rom.H04.sequence'])
  assert.deepEqual(result.groups.hidden.sequence.deviceOnly, ['H04'])
  assert.equal(result.groups.hidden.sequence.closedLoop, 0)
})

test('reject missing, active, malformed or mismatched trial records during audit', t => {
  const { path, edit } = mock(t)
  edit('budget', b => { b.output++ })
  assert.equal(audit(path).reconciled, false)
  edit('rom.Q01.sequence', row => { row.id = 'Q02' })
  assert.throws(() => audit(path), /case ID/)
  rmSync(join(path, 'rom.Q01.sequence.json'))
  assert.throws(() => audit(path), { code: 'ENOENT' })
  writeFileSync(join(path, 'active'), 'busy')
  assert.throws(() => audit(path), /incomplete/)
})
