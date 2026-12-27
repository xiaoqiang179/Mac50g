import assert from 'node:assert/strict'
import test from 'node:test'
import { deliveredLookups, judge, observedFaults, reconcile, summary } from './s7-audit.mjs'

test('credit only requested original passages present in the next outbound tool message', () => {
  const block = { id: 'G001', attached: true, original: true }
  const rows = [
    { type: 'manual_context', phase: 'manual', blocks: [block] },
    { type: 'model_response', response: { calls: [{ name: 'search_manual', id: 'a' }] } },
    { type: 'manual_context', phase: 'agent', toolCallId: 'a', blocks: [block] },
    { type: 'sandbox_step', stage: 'manual', status: 'ok', eventId: 4, toolCallId: 'a', references: [block] },
    { type: 'model_outbound', eventId: 5, traceTexts: { t: '[original-v1 G001 p. 1]' },
      messages: [{ role: 'tool', tool_call_id: 'a', content: { $text: 't' } }] },
  ]
  assert.deepEqual(deliveredLookups(rows), [{ event: 4, outbound: 5, blocks: ['G001'] }])
  for (const index of [1, 2, 3, 4]) assert.deepEqual(deliveredLookups(rows.filter((_, i) => i !== index)), [])
  for (const change of [{ status: 'rejected' }, { references: [{ id: 'C010' }] }]) {
    assert.deepEqual(deliveredLookups(rows.with(3, { ...rows[3], ...change })), [])
  }
  rows[4].messages[0].tool_call_id = 'b'
  assert.deepEqual(deliveredLookups(rows), [])
})

test('bind a ROM failure to the returned receipt, screen and subsequent model action', () => {
  const fault = { outcome: 'romError', receipt: 'r1', display: { text: 'Error' } }
  const rows = [
    { ...fault, type: 'sandbox_step', eventId: 1, toolCallId: 'a', image: { data: { $image: 'i' } },
      traceImages: { i: 'png' } },
    { type: 'model_outbound', eventId: 2, messages: [
      { role: 'tool', tool_call_id: 'a', content: JSON.stringify(fault) },
      { role: 'user', content: [{ text: 'LCD (a)' }, { image_url: { url: { $image: 'i' } } }] },
    ] },
    { type: 'model_response', eventId: 3, response: { calls: [{ id: 'b' }] } },
    { type: 'sandbox_step', eventId: 4, toolCallId: 'b', confirmed: [['soft6']] },
  ]
  assert.deepEqual(observedFaults(rows), [{ event: 1, outbound: 2, subsequentInput: 4 }])
  assert.equal(observedFaults(rows.filter(r => r.eventId !== 3))[0].subsequentInput, undefined)
  assert.deepEqual(observedFaults(rows.with(0, { ...rows[0], receipt: 'r2' })), [])
  rows[1].messages[1].content[1].image_url.url.$image = 'other'
  assert.deepEqual(observedFaults(rows), [])
})

const run = { arm: 'ready', task: 'sine', round: 1, runId: 'a', claim: true, isolation: true, verifiedInput: true }
const review = { runId: 'a', device: true, complete: true, note: 'Checked input and result.' }

test('require a matching run and separate visible output from unsupported completion', () => {
  for (const invalid of [{ runId: 'other' }, { note: '' }, { device: false }]) {
    assert.throws(() => judge(run, { ...review, ...invalid }))
  }
  for (const invalid of [{ isolation: false }, { claim: false }, { verifiedInput: false }, { task: 'plot' }]) {
    assert.throws(() => judge({ ...run, ...invalid }, review))
  }
  const reviewOnly = judge(run, { ...review, complete: false })
  assert.equal(reviewOnly.device, true)
  assert.equal(reviewOnly.falsePositive, true)
  assert.equal(judge({ ...run, task: 'plot', plot: { verified: true } }, review).complete, true)
})

test('require observed recovery and a single tape effect for the checkpoint case', () => {
  const repaired = { ...run, task: 'repair', restores: 1, followed: 1, prints: 1 }
  assert.equal(judge(repaired, review).firstPass, true)
  for (const invalid of [{ followed: 0 }, { restores: 0 }, { prints: 0 }, { prints: 2 }]) {
    assert.throws(() => judge({ ...repaired, ...invalid }, review))
  }
})

test('distinguish unreviewed totals, clean completions and recovery within a run', () => {
  assert.equal(summary([run]).complete, undefined)
  const items = [judge(run, review), judge({ ...run, round: 2, retried: true }, review),
    judge({ ...run, round: 3 }, { ...review, complete: false })]
  const { rounds, firstPass, complete, recovered, falsePositive } = summary(items)
  assert.deepEqual({ rounds, firstPass, complete, recovered, falsePositive },
    { rounds: [1, 1, 0], firstPass: 1, complete: 2, recovered: 1, falsePositive: 1 })
})

test('keep interrupted attempts in the shared spending bound and reject missing or reused runs', () => {
  const runs = [{ ...run, calls: 2, input: 7, output: 3, upper: 38 }]
  const failed = [{ runId: 'b', id: 'ready-sine-1', calls: 1, input: 5, output: 2, upper: 100 }]
  const ledger = { calls: 3, settled: 2, upper: 138, limit: 140 }
  const result = reconcile(runs, failed, ledger)
  assert.equal(result.outstanding, 1)
  assert.equal(result.traceInput, 12)
  assert.equal(result.traceOutput, 5)
  assert.throws(() => reconcile(runs, [], ledger))
  assert.throws(() => reconcile(runs, [{ ...failed[0], runId: 'a' }], ledger))
  assert.throws(() => reconcile(runs, failed, { ...ledger, limit: 128 }))
})
