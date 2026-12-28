import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { audit, perTrial, selectedPlot } from './a3-audit.mjs'
import { a3Cases } from './s7-cases.mjs'

const builds = {
  old: '450e3a00ca72d8975556d12cb825010d03c74511a4382d6ad8ac82b4863e8fd6',
  new: 'd3520273536a31106b8ab92eb6ae038cc50ce837df15b3b27d70f3b60350abdc',
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'a3-audit-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const save = (name, data) => writeFileSync(join(root, name), JSON.stringify(data))
  mkdirSync(join(root, 'logs'))
  const reviews = {}
  function create(arm, task, round, customize = () => {}) {
    const [fixture, intent] = a3Cases[task]
    const privateRun = fixture === 'ready'
    const id = [arm, task, round].join('-')
    const header = { arm, task, round, fixture, runId: id, file: id + '.jsonl', build: builds[arm] }
    const display = { text: "RAD XYZ DEC R= 'X'\n{HOME}", kind: 'mainStack', modifiers: 0 }
    const before = { stack: { depth: 0, levels: [] }, display, image: { mediaType: 'image/png', data: 'test-pixels' },
      bytes: 0, main: true, printer: { text: '', bytes: 0 } }
    const record = { ...header, calls: 1, http: [200], upper: 28,
      audit: { before, samePaper: true, approvedPrefix: true, receiptMatches: true, keys: [],
        keyCount: 0, edgeCount: 0, edges: [] } }
    const options = { maxIterations: 48, timeoutMs: 600000, vision: true, sandboxOnly: privateRun, thinking: true }
    const model = 'deepseek-v4-flash'
    const start = { type: 'run_start', intent, provider: 'deepseek', options, model }
    const original = { id: 'G1', attached: true, original: '[original-v1 G1 text]' }
    const manual = { type: 'manual_context', phase: 'manual', mode: 'vector',
      blocks: [original], hits: ['G1', 'G2', 'G3', 'G4', 'G5'] }
    const content = arm === 'old' ? [{ type: 'text', text: intent }, { type: 'text', text: original.original }] : intent
    const outbound = { type: 'model_outbound', messages: [{ role: 'user', content }],
      tools: arm === 'old' ? [] : [{ function: { name: 'search_manual' } }],
      model, max_tokens: 16384, stream: true, thinking: { type: 'enabled' } }
    const reply = { type: 'model_response', iteration: 1, modelMetrics: { usage: { inputTokens: 10, outputTokens: 1 } },
      response: { kind: 'final', text: 'No actions.' } }
    const result = { status: 'rejected', answer: 'Local stop', keys: [], verified: false }
    if (arm === 'new') Object.assign(result, { answer: reply.response.text, answerDelivered: true, status: 'answered' })
    const steps = []
    if (privateRun) steps.push({ type: 'sandbox_step', role: 'sandbox', stage: 'start', status: 'ok',
      stack: before.stack, printer: before.printer, display })
    const end = { type: 'run_end', result, durationMs: 20 }
    const review = reviews[id] = { runId: id, device: false, complete: false, claimed: false,
      premature: false, extraActions: 0, recoveryAttempted: false, note: 'Checked recorded failure.' }
    customize({ result, header, record, before, review, steps, reply, manual, outbound })
    const rows = [start, ...(arm === 'old' ? [manual] : []), outbound, reply, ...steps, end]
    save(id + '.start.json', header)
    save(id + '.json', { ...record, status: result.status, verified: result.verified, answerDelivered: result.answerDelivered })
    writeFileSync(join(root, 'logs', header.file), rows.map((r, i) =>
      JSON.stringify({ ...r, runId: id, eventId: i + 1 })).join('\n'))
    writeFileSync(join(root, id + '.txt'), id + ' Test runSandboxPeer() passed')
    return id
  }
  const ledger = { calls: 60, settled: 60, upper: 1680, limit: 16_000_000, input: 600, output: 60 }
  function suite() {
    for (const arm of ['old', 'new']) for (const task of Object.keys(a3Cases)) {
      for (const round of [1, 2, 3]) create(arm, task, round)
    }
    save('budget.json', ledger)
  }
  const check = () => {
    save('reviews.json', reviews)
    return audit(root)
  }
  return { root, create, check, reviews, save, suite, ledger }
}

test('require all 60 slots, the frozen builds and matching reviews, initial states and charges', t => {
  const { root, check, reviews, create, suite, save, ledger } = fixture(t)
  suite()
  const stats = check().comparison
  assert.equal(stats.fresh.old.n, 24)
  assert.equal(stats.regression.new.n, 6)
  assert.equal(stats.fresh.new.delivered, 24)
  assert.equal(stats.fresh.old.delivered, 0)
  assert.equal(stats.fresh.new.complete, 0)
  const replace = mutate => create('old', 'logic', 3, mutate)
  replace(({ manual }) => manual.hits.reverse())
  assert.throws(check, /initial sources/)
  replace(({ before }) => { before.image.data = 'different' })
  assert.throws(check, /initial LCD/)
  replace(({ record }) => { record.build = builds.new })
  assert.throws(check, /agent build/)
  const id = replace()
  save('budget.json', { ...ledger, input: 1 })
  assert.throws(check)
  save('budget.json', ledger)
  reviews[id].runId = 'different'
  assert.throws(check, /judgment/)
  delete reviews[id]
  assert.throws(check, /judgments/)
  assert.throws(() => perTrial(root, '../unsafe'))
  save('another.start.json', {})
  assert.throws(check, /launches/)
})

test('match legacy answers to accepted closing calls and the actual expanded answer', t => {
  const { root, create } = fixture(t)
  for (const task of ['committee', 'logic']) {
    const sandbox = task === 'logic'
    const run = change => create('old', task, 1, ({ result, reply, steps }) => {
      const id = 'answer-id'
      Object.assign(result, { completion: 'partial', status: 'partial',
        answer: (sandbox ? 'Private only.\n\n' : '') + 'Read 4.' })
      reply.response = { kind: 'tool_calls', calls: [{ id, name: sandbox ? 'finish_sandbox' : 'finish_task',
        arguments: { answer: 'Read {{f1}}.', values: ['4'] } }] }
      const receipt = { type: sandbox ? 'sandbox_step' : 'agent_decision', toolCallId: id, iteration: 1,
        role: 'sandbox', status: 'verified', completion: 'partial', stage: sandbox ? 'finish' : 'finish_task' }
      steps.push(receipt)
      change?.(receipt, result)
    })
    assert.equal(perTrial(root, run()).delivered, true)
    assert.throws(() => perTrial(root, run(r => { r.toolCallId = 'another' })))
    assert.throws(() => perTrial(root, run((_, result) => { result.answer = 'Read 7.' })))
    assert.equal(perTrial(root, run((r, result) => {
      r.status = 'rejected'
      delete r.completion
      delete result.completion
    })).delivered, false)
  }
})

test('a partial host status can deliver a supported natural answer, missing evidence cannot', t => {
  const { root, create, check, suite, reviews } = fixture(t)
  suite()
  const id = create('new', 'duration', 2, ({ steps, result, review, reply }) => {
    result.status = 'partial'
    result.answer = reply.response.text = 'Read the time and verified the page.'
    Object.assign(review, { device: true, complete: true, claimed: true })
    steps.push({ type: 'sandbox_step', role: 'sandbox', stage: 'run', edges: [{ pressed: true }] })
  })
  assert.equal(check().comparison.fresh.new.complete, 1)
  reviews[id].claimed = false
  assert.throws(check, /Unsupported completion/)
  create('new', 'duration', 2, ({ result }) => { result.answer = 'Edited prose' })
  assert.throws(() => perTrial(root, id), /Delivery/)
  create('new', 'duration', 2, ({ outbound }) => { outbound.messages[0].content = 'Different request' })
  assert.throws(() => perTrial(root, id))
})

test('an early stop with no helper stays in the denominator, other native failures are fatal', t => {
  const { create, root, check, suite } = fixture(t)
  suite()
  const id = create('new', 'logic', 2, ({ steps }) => { steps.length = 0 })
  const native = join(root, id + '.txt')
  writeFileSync(native, id + ' The peer did not exercise a sandbox helper.')
  assert(check().reports.find(item => item.runId === id).noHelper)
  writeFileSync(native, id + ' The peer did not exercise a sandbox helper.\nrecorded an issue at unexpected preflight')
  assert.throws(check, /Native failure/)
})

test('enforce separate opening retrieval, ownership and transport checks', t => {
  const { root, create } = fixture(t)
  const old = mutate => perTrial(root, create('old', 'committee', 1, mutate))
  const modern = mutate => perTrial(root, create('new', 'logic', 1, mutate))
  assert.throws(() => old(({ outbound }) => { outbound.messages[0].content.pop() }), /manual material/)
  assert.throws(() => old(({ record }) => { record.audit.approvedPrefix = false }), /isolation/)
  assert.throws(() => modern(({ record }) => { record.http = [429] }), /HTTP/)
  assert.throws(() => modern(({ outbound }) => { outbound.tools.push({ function: { name: 'read_calculator' } }) }),
    /isolation/)
  assert.throws(() => modern(({ outbound }) => { outbound.tools.push({ function: { name: 'finish_sandbox' } }) }))
  assert.throws(() => modern(({ steps, manual }) => { steps.unshift(manual) }))
})

test('explicit graph selection checks the exact confirmed frame and alternate plot form', () => {
  const form = { type: 'sandbox_step', role: 'sandbox', status: 'ok', runId: 'r', conversation: 'c', task: 1,
    attempt: 1, revision: 1, session: 's', instance: 'i', eventId: 1, receipt: 'a',
    display: { kind: 'form', text: "PLOT SETUP\nType: Function ∠:Rad\nEQ:COS(X)\nIndep:'X'" } }
  const graph = { ...form, eventId: 2, receipt: 'b', display: { kind: 'graph' } }
  const rows = [form, graph, { ...graph, eventId: 3 }]
  const selected = selectedPlot(rows, 2)
  assert.equal(selected.equationSource, 'plotSetup')
  assert.equal(selected.reason, 'missingWindow')
  assert.equal(selected.graphEvent, 2)
  assert.equal(selectedPlot(rows).graphEvent, 3)
  assert.throws(() => selectedPlot(rows, 1), /confirmed graph/)
  assert.throws(() => selectedPlot(rows, 4), /confirmed graph/)
  form.display.text = form.display.text.replace('Rad', 'Deg')
  assert.equal(selectedPlot(rows, 2).reason, 'missingEquation')
})
