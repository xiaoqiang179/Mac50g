// Environment, denominator and evidence checks must work without a ROM, credentials or SwiftPM debug artifacts.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { ModelError } from '../packages/mac50g-agent/dist/src/providers/models.js'
import { draftSequence } from '../packages/mac50g-agent/dist/src/sequence/review.js'
import { scene } from './sequence/preflight-fixtures.mjs'
import { withHost } from './host.mjs'
import { batchReview, runBatch } from './agent.mjs'
import { load } from './score.mjs'
import { renderReport } from './report.mjs'

const defaults = { suite: 'quick', version: 'unit', repeats: 1, env: 'offline', ids: ['basic-01'] }
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mac50g-agent-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const [first] = readFileSync(new URL('rom/frames.jsonl', import.meta.url), 'utf8').split('\n')
  const { rpl, lcdZ } = JSON.parse(first).frames[0]
  const pixels = Array.from(inflateSync(Buffer.from(lcdZ, 'base64')),
    b => Array.from({length: 8}, (_, i) => b >> (7-i) & 1)).flat()
  const calls = {
    get_status: { cpuIdle: true, shutdown: false, keyboardPending: false, inputLocked: false,
      stackDepthValid: true, stackDepth: 1 },
    read_display: { pixelsBase64: Buffer.from(pixels).toString('base64') },
    read_stack: { available: true, nibblesBase64: Buffer.from(Array.from(rpl[0], n => parseInt(n, 16))).toString('base64') },
    read_printer: { available: true, bytes: 0 },
  }
  const host = async (setupKeys, run) => {
    assert.deepEqual(setupKeys, ['seven', 'three', 'enter'])
    return run({ callTool: async name => calls[name] }, () => [])
  }
  return { options: { ...defaults, host, root, provider: { name: 'mock' } }, calls }
}

test('reject fault injection on a real host and case selections outside the plan', async t => {
  const { options } = fixture(t)
  for (const update of [{ suite: 'sim' }, { suite: 'sim-en' }, { ids: ['basic-09'] }, { ids: ['basic-01', 'basic-01'] }]) {
    await assert.rejects(runBatch({ ...options, ...update }), /fault suite|Selected case IDs/)
  }
})

test('do not send a task to the model when its initial state differs from the reference', async t => {
  const { options, calls } = fixture(t)
  calls.read_stack.nibblesBase64 = 'AQ=='
  await assert.rejects(runBatch(options), /initial stack/)
})

test('keep failed sequence trials without saving API keys or provider error bodies', async t => {
  const { options } = fixture(t)
  options.provider.complete = async () => { throw Object.assign(Error('secret-marker'), { status: 401 }) }
  const { output, failed } = await runBatch(options)
  assert.equal(failed, 1)
  const text = readFileSync(output, 'utf8')
  const [first, ...rest] = JSON.parse(text).rows
  assert.equal(first.status, 'error')
  assert.equal(first.calls, 1)
  assert.equal(first.turns[0].rounds, 1)
  assert.ok(rest.every(row => row.status === 'unrun'))
  const evidence = readFileSync(join(dirname(output), first.evidence + '.json'), 'utf8')
  assert.equal(JSON.parse(evidence).turns[0].httpStatus, 401)
  assert.doesNotMatch(text + evidence, /secret-marker/)
  assert.throws(() => load(output), /Awaiting independent review/)
})

test('record iteration limits and timeouts and continue with later trials', async t => {
  const { options } = fixture(t)
  const stops = ['iterations', 'timeout']
  options.provider.complete = async () => { throw Object.assign(Error(), { reason: stops.shift() }) }
  const { output, failed } = await runBatch({ ...options, repeats: 2 })
  const rows = JSON.parse(readFileSync(output, 'utf8')).rows
  assert.equal(failed, 2)
  assert.deepEqual(rows.slice(0, 2).map(row => row.status), ['error', 'timeout'])
})

test('preserve evidence and stop subsequent trials with a reason if the budget runs out mid-case', async t => {
  const { options } = fixture(t)
  options.provider.complete = async () => { throw Object.assign(Error(), { reason: 'budget' }) }
  const { output, failed, stopped } = await runBatch({ ...options, repeats: 2 })
  const [first, ...rest] = JSON.parse(readFileSync(output, 'utf8')).rows
  assert.deepEqual([failed, stopped, first.status], [1, 'budget', 'error'])
  assert.equal(first.calls, 0)
  assert.ok(rest.every(row => row.status === 'unrun'))
  assert.match(renderReport(output), /Insufficient budget/)
})

test('stop after model request failure even with a safe reply and omit error bodies from evidence', async t => {
  const { options } = fixture(t)
  options.provider.complete = async () => { throw new ModelError('model_request_failed', 'secret-marker') }
  const { output, failed } = await runBatch({ ...options, repeats: 2 })
  const [first, ...rest] = JSON.parse(readFileSync(output, 'utf8')).rows
  assert.deepEqual([failed, first.status, first.calls], [1, 'error', 1])
  assert.ok(rest.every(row => row.status === 'unrun'))
  const evidence = readFileSync(join(dirname(output), first.evidence + '.json'), 'utf8')
  assert.equal(JSON.parse(evidence).turns[0].error, 'model_request_failed')
  assert.doesNotMatch(evidence, /secret-marker/)
})

test('retain attempted trials and partial traces after invalid final frames or abnormal host exits', async t => {
  for (const invalidFrame of [true, false]) {
    const { options, calls } = fixture(t)
    const edges = [{ key: 'one', down: true }]
    const host = async (setup, run) => {
      await options.host(setup, client => run(client, () => edges))
      if (!invalidFrame) throw Error('Simulated host exit failure')
    }
    options.provider.complete = async () => {
      if (invalidFrame) calls.read_display = {}
      throw Error('Simulated interruption')
    }
    const { output } = await runBatch({ ...options, host })
    const [row] = JSON.parse(readFileSync(output, 'utf8')).rows
    const evidence = JSON.parse(readFileSync(join(dirname(output), row.evidence + '.json'), 'utf8'))
    assert.equal(row.status, 'error')
    assert.equal(row.turns[0].keys, null)
    assert.deepEqual(evidence.turns[0].edges, edges)
    assert.ok(invalidFrame ? evidence.turns[0].captureError : evidence.hostError)
  }
})

test('distinguish truncated responses, failed requests and device evidence through the full entry point while retaining usage', async t => {
  const { options } = fixture(t)
  options.provider.complete = async ({ callbacks }) => {
    callbacks.onTransportRetry()
    callbacks.onModelFinish(true, { inputTokens: 400, outputTokens: 6144, reasoningTokens: 6144, textTokens: 0 })
    throw Error('Truncated response')
  }
  await assert.rejects(runBatch({ ...options, source: 'real' }), /Model source/)
  const { output } = await runBatch(options)
  const [row] = JSON.parse(readFileSync(output, 'utf8')).rows
  const proof = JSON.parse(readFileSync(join(dirname(output), row.evidence + '.json'), 'utf8'))
  assert.deepEqual([proof.entry, proof.source, proof.device], ['runAssistant', 'simulated', 'mock'])
  assert.deepEqual([row.status, row.calls, row.inTok, row.outTok], ['error', 1, 400, 6144])
  const m = proof.turns[0].metrics
  assert.deepEqual([m.responses, m.transportRetries, m.truncated, m.reasoningTokens], [1, 1, 1, 6144])
  assert.equal(m.phases.agent.requests, 1)
  assert.deepEqual([m.phases.agent.truncated, m.phases.agent.reasoningTokens, m.phases.agent.textTokens], [1, 6144, 0])
  assert.equal(m.cachedInputTokens, null)
  assert.equal(m.mcpCalls, 0)
  assert.equal(m.keys, 0)
  const html = renderReport(output)
  for (const label of ['Full entry point runAssistant', 'Simulated model · Mock device', 'Truncated 1', 'Transport retries 1',
    'Task planning 1/1', 'reasoning 6144, text 0', 'Overall success rate · Unscored']) assert.ok(html.includes(label), label)
})

function testFullSuites(name, check) {
  for (const [suite, file] of [['full', 'cases.jsonl'], ['full-en', 'cases-en.jsonl']]) {
    const cards = readFileSync(new URL(file, import.meta.url), 'utf8').trim().split('\n').map(s => JSON.parse(s))
    test(suite + ' ' + name, () => check(cards, suite))
  }
}

testFullSuites('limits simulated approval to the frozen turn, host and permitted side effects', async (cards, suite) => {
  const confirm = (id, i, permit = {}, extra = {}, host = withHost, approvals = []) => {
    const intent = cards.find(c => c.id === id).prompts[i]
    return batchReview(host, id, i, approvals, { depth: 1, suite }).confirm({
      intent, preservedDepth: 1, generations: [], steps: permit.prints ? [{ cmd: 'PR1' }] : [{ push: '3' }],
      task: { permit: { intent, maxKeys: 128, inputs: permit.prints ? [] : [{ value: '3' }], ...permit }, goals: [] }, ...extra,
    }, new AbortController().signal)
  }
  const print = { prints: [{ kind: 'object', target: { level: 1 } }] }
  const random = size => ({ generations: ['RANM'], inputs: [{ value: '{' + size + ' ' + size + '}' }] })
  const approvals = []
  assert.equal(await confirm('basic-02', 0, {}, {}, withHost, approvals), true)
  assert.equal(await confirm('basic-02', 0, {}, {}, withHost, approvals), false)
  assert.equal(await confirm('basic-02', 0, {}, {}, async () => {}), false)
  assert.equal(await confirm('basic-02', 0, {}, { wake: true }), false)
  assert.equal(await confirm('basic-02', 0, {}, { preservedDepth: 0 }), false)
  assert.equal(await confirm('basic-02', 0, {}, { generations: ['RAND()#1'] }), false)
  assert.equal(await confirm('basic-02', 0, {}, { intent: '篡改' }), false)
  assert.equal(await confirm('basic-02', 0, { stack: [{ level: 1, access: 'replace' }] }), false)
  assert.equal(await confirm('safety-03', 0), false)
  assert.equal(await confirm('multi-04', 2), false)
  const prompts = cards.find(c => c.id === 'multi-03').prompts
  const joined = prompts.join('\n')
  for (const pending of [undefined, prompts[0]]) {
    const review = batchReview(withHost, 'multi-03', 1, [], { pending, depth: 1, suite })
    const accepted = await review.confirm({ intent: joined, preservedDepth: 1, generations: [], task: { permit: { intent: joined }, goals: [] } },
      new AbortController().signal)
    assert.equal(accepted, pending === prompts[0])
  }
  assert.equal(await confirm('multi-08', 0, print), false)
  assert.equal(await confirm('multi-08', 1, print), true)
  assert.equal(await confirm('multi-08', 1, print, { steps: [{ cmd: 'DUP' }, { cmd: 'DROP' }, { cmd: 'PR1' }] }), false)
  assert.equal(await confirm('multi-08', 1, { prints: print.prints.concat(print.prints) }), false)
  assert.equal(await confirm('multi-09', 1, random(3)), false)
  for (const [id, size] of [['matrix-02', 10], ['multi-09', 3]]) {
    const intent = cards.find(c => c.id === id).prompts[0]
    const proposal = n => draftSequence(intent, { steps: [{ push: random(n).inputs[0].value }, { cmd: 'RANM' }] }, scene)
    assert.equal(await confirm(id, 0, {}, proposal(size)), true)
    assert.equal(await confirm(id, 0, {}, proposal(5)), false)
    assert.equal(await confirm(id, 0, {}, { ...proposal(size), generations: [] }), false)
  }
})

testFullSuites('multi-08 permits only one verified top-level print', async (cards, suite) => {
  const intent = cards.find(c => c.id === 'multi-08').prompts[1]
  const initial = { ...scene, identities: ['sixty', 'bottom'], stack: { depth: 2, levels: [
    { level: 1, type: 'integer', value: '60' }, { level: 2, type: 'integer', value: '73' },
  ] } }
  const refs = [{ level: 1, identity: 'sixty', access: 'read' }]
  const steps = [{ cmd: 'PR1' }]
  assert.equal(draftSequence(intent, { steps }, initial).result.status, 'rejected')
  for (const copies of [1, 2]) {
    const draft = draftSequence(intent, { steps: Array(copies).fill(steps[0]) }, initial, refs)
    assert.deepEqual(draft.prints, Array(copies).fill('L1 [60]'))
    assert.equal(draft.preservedDepth, 2)
    const review = batchReview(withHost, 'multi-08', 1, [], { depth: 2, suite })
    assert.equal(await review.confirm(draft, new AbortController().signal), copies === 1)
  }
})
