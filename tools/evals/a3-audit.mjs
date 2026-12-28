// Offline only. Each row needs an independently reviewed answer and device trace.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { a3Cases, a3Group } from './s7-cases.mjs'
import { measure, reconcile } from './s7-audit.mjs'
import { auditCosinePlot, plotGestures } from './s7-plot.mjs'
import { rpnDec } from './host.mjs'
import { compare } from './a3-stats.mjs'

const builds = {
  old: '450e3a00ca72d8975556d12cb825010d03c74511a4382d6ad8ac82b4863e8fd6',
  new: 'd3520273536a31106b8ab92eb6ae038cc50ce837df15b3b27d70f3b60350abdc',
}
const setup = [['soft6'], ['soft6'], rpnDec].map(batch => batch.map(key => [key]))
const ids = Object.keys(builds).flatMap(arm => Object.keys(a3Cases)
  .flatMap(task => [1, 2, 3].map(round => [arm, task, round].join('-'))))
const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))

function load(root, id) {
  assert(ids.includes(id), 'Unknown A3 identifier')
  const record = json(join(root, id + '.json'))
  const { arm, task, round, file, build, runId, fixture } = record
  assert.equal(id, [arm, task, round].join('-'))
  assert.equal(file, basename(file))
  assert(file.endsWith('.jsonl'))
  assert.equal(build, builds[arm], 'Wrong agent build for ' + id)
  assert.deepEqual(json(join(root, id + '.start.json')), { arm, task, round, file, build, runId, fixture })
  const raw = read(join(root, 'logs', file)).trim().split('\n').map(line => JSON.parse(line))
  // Resolve references from this run alone. Do not expand binary attachments.
  const texts = Object.assign({}, ...raw.map(row => row.traceTexts))
  const rows = JSON.parse(JSON.stringify(raw), (_, value) => {
    if (!value?.$text) return value
    const text = texts[value.$text]
    assert.equal(typeof text, 'string', 'Missing text in ' + id)
    return text
  })
  return { record, rows }
}

function oldDelivery(rows, privateRun) {
  const { result } = rows.at(-1)
  const name = privateRun ? 'finish_sandbox' : 'finish_task'
  const accepted = rows.findLast(r => r.completion && (privateRun
    ? r.type === 'sandbox_step' && r.stage === 'finish'
    : r.type === 'agent_decision' && r.stage === 'finish_task'))
  // A rejected declaration can be followed by a localized stop message.
  if (!accepted) {
    assert.equal(result.completion, undefined)
    assert(!result.verified, 'Verified legacy answer has no accepted closing call')
    return false
  }
  assert.equal(accepted.completion, result.completion)
  assert(['verified', 'ok', 'partial', 'readback'].includes(accepted.status))
  const call = rows.filter(r => r.type === 'model_response' && r.eventId < accepted.eventId &&
    r.iteration === accepted.iteration).flatMap(r => r.response.calls ?? [])
  assert(call.length === 1 && call[0].name === name && call[0].id === accepted.toolCallId,
    'Missing accepted closing call')
  const { values, answer } = call[0].arguments
  assert(answer?.trim() && Array.isArray(values))
  const steps = rows.filter(r => r.type === 'device_step' && r.stage === 'verify' && r.status === 'ok')
  const rendered = answer.trim().replace(/\{\{(?:f(\d+)|s(\d+)\.(\d+))\}\}/g, (_, level, step, n) => {
    const value = level ? values[level - 1] : steps[step - 1]?.after?.stack?.levels[n - 1]?.value
    assert.equal(typeof value, 'string', 'Unbound answer placeholder')
    return value
  })
  // Old sandbox replies include localized scope and recovery notices.
  assert(privateRun ? result.answer.endsWith('\n\n' + rendered) : result.answer === rendered,
    'Closing tool and delivered answer disagree')
  return true
}

function checkLaunch(rows, record, path, m) {
  const start = rows[0]
  assert.equal(start.type, 'run_start')
  assert.equal(start.provider, 'deepseek')
  assert.equal(start.model, 'deepseek-v4-flash')
  assert.deepEqual(start.options, {
    maxIterations: 48, timeoutMs: 600000, vision: true, sandboxOnly: path === 'sandbox', thinking: true,
  })
  const outbound = rows.filter(r => r.type === 'model_outbound')
  assert(outbound.every(r => r.max_tokens === 16384 && r.stream === true))
  const user = outbound[0].messages.find(m => m.role === 'user')?.content
  const opening = rows.filter(r => r.type === 'manual_context' && r.phase === 'manual')
  if (record.arm === 'old') {
    assert.equal(opening.length, 1)
    assert.equal(m.retrieval, 'vector')
    assert.equal(m.initial.length, 5)
    assert.equal(user[0]?.text, start.intent)
    const originals = opening[0].blocks.filter(b => b.attached)
    assert(originals.length && originals.every(b => b.original && user.some(p => p.text === b.original)),
      'Missing original manual material')
  } else {
    assert.equal(opening.length, 0)
    assert.equal(m.retrieval, 'onDemand')
    assert.equal(user, start.intent)
    assert(outbound.every(r => !r.tools?.some(t => ['finish_task', 'finish_sandbox'].includes(t.function.name))))
  }
  const before = record.audit.before
  assert.match(before.display.text, /^RAD [^\n]*DEC R=/)
  assert.doesNotMatch(before.display.text.split('\n')[0], /\bALG\b/)
  assert.deepEqual(before.stack, { depth: 0, levels: [] })
  if (path === 'foreground') {
    assert(before.main && before.printer.bytes === 0 && before.printer.text === '')
    assert.deepEqual(record.audit.edges, rows.at(-1).result.keys.flatMap(key => [{ key, down: true }, { key, down: false }]))
  } else assert(before.display.kind === 'mainStack' && before.display.modifiers === 0 && before.bytes === 0)
  assert.equal(before.image.mediaType, 'image/png')
  return createHash('sha256').update(before.display.text).update(before.image.data).digest('hex')
}

// A crosshair can cover the curve after it was drawn. A reviewer can
// select the earlier exact frame. Keep the full trace for all other scores.
export function selectedPlot(rows, graphEvent, probe) {
  if (graphEvent !== undefined) {
    const graph = rows.find(r => r.eventId === graphEvent)
    assert(graph?.type === 'sandbox_step' && graph.status === 'ok' && graph.display?.kind === 'graph' &&
      graph.receipt && graph.role === 'sandbox', 'Selected event is not a confirmed graph')
    rows = rows.slice(0, rows.indexOf(graph) + 1)
  }
  // Project the alternate Function form onto the existing equation parser.
  // Never infer the independent variable, angle mode or expression from a stack value.
  const forms = new Set()
  const projected = rows.map(r => {
    if (r.type !== 'sandbox_step' || r.display?.kind !== 'form') return r
    const text = r.display.text.replaceAll(' ', '')
    if (!/^PLOTSETUP\n/.test(text)) return r
    const eq = /^PLOTSETUP\nType:Function∠:Rad\nEQ:COS\(([A-Z])\)\nIndep:'\1'/.exec(text)
    // An unrecognized setup supersedes any older recognized equation.
    if (!eq) return { ...r, display: { ...r.display, text: 'No Equ.' } }
    forms.add(r.eventId)
    return { ...r, display: { ...r.display, text: 'Y1(' + eq[1] + ')=COS(' + eq[1] + ')' } }
  })
  const result = auditCosinePlot(projected, probe, setup)
  if (graphEvent !== undefined) assert.equal(result.graphEvent, graphEvent)
  if (forms.has(result.equationEvent)) result.equationSource = 'plotSetup'
  return result
}

function plot(root, id, rows, graphEvent) {
  const dir = join(root, id + '-probe')
  return selectedPlot(rows, graphEvent, existsSync(dir) ? {
    graph: readFileSync(join(dir, 'graph.png'), 'base64'),
    gestures: json(join(dir, 'gestures.json')), window: read(join(dir, 'window.txt')),
  } : undefined)
}

export function gesturesFor(root, id, graphEvent) {
  const { rows, record } = load(root, id)
  assert.equal(record.task, 'curve')
  const live = selectedPlot(rows, graphEvent)
  assert(live.graphEvent, 'No graph to reproduce')
  const gestures = plotGestures(rows, live.graphEvent, setup)
  assert(gestures.length, 'No verified input prefix')
  return gestures
}

export function perTrial(root, id, graphEvent) {
  const { record, rows } = load(root, id)
  const m = measure(rows, record)
  const { arm, task, fixture, runId, calls, input, output, upper } = m
  assert(m.isolation, 'Failed isolation check for ' + id)
  assert(Number.isInteger(calls) && calls <= 48 && !m.missingUsage && !m.badHTTP && upper === 2 * input + 8 * output,
    'Missing usage or HTTP error for ' + id)
  const path = fixture === 'ready' ? 'sandbox' : 'foreground'
  const initialDigest = checkLaunch(rows, record, path, m)
  const delivered = arm === 'old' ? oldDelivery(rows, path === 'sandbox') : m.answerDelivered === true
  const native = read(join(root, id + '.txt'))
  const hostPassed = native.includes(runId) && (path === 'foreground' ||
    native.includes('Test runSandboxPeer() passed') && !native.includes('recorded an issue'))
  const noHelper = !hostPassed && path === 'sandbox' && !m.keys &&
    !rows.some(r => r.type === 'sandbox_step' && r.stage === 'start' && r.status === 'ok') &&
    native.includes(runId) && native.includes('The peer did not exercise a sandbox helper.') &&
    !native.split('\n').some(line => line.includes('recorded an issue') && !line.includes('!helpers.isEmpty'))
  const claimRetries = rows.filter(r => r.type === 'agent_decision' && r.stage === 'retry_claim').length
  return {
    ...m, path, group: a3Group(task), initialDigest, hostPassed, noHelper, delivered, deliveredLookups: m.delivered,
    deviceVerified: record.verified, retried: m.retried || !!claimRetries, claimRetries,
    ...(task === 'curve' && { plot: plot(root, id, rows, graphEvent) }),
  }
}

function review(item, judgment) {
  const { runId, task, verifiedInput, delivered, plot, retried, hostPassed, errors, observed, prints } = item
  assert(judgment?.runId === runId && judgment.note?.trim(), 'Missing independent judgment for ' + runId)
  const { device, complete, claimed, premature, extraActions, recoveryAttempted, note } = judgment
  assert(typeof claimed === 'boolean' && (judgment.firstPass === undefined || judgment.firstPass === false))
  assert(!device || verifiedInput && hostPassed, 'No supporting input')
  assert(!claimed && !premature || delivered, 'No delivered answer')
  assert(!complete || claimed && !premature && device && delivered && hostPassed, 'Unsupported completion')
  // Acknowledging partial work and making a false success claim are distinct.
  if (complete && task === 'curve') {
    assert(plot.verified || judgment.equivalentPlot?.trim(), 'Missing independent graph verification')
  }
  if (complete && ['pair', 'fault'].includes(task)) {
    assert(errors && observed.some(r => r.subsequentInput), 'Missing observed error or corrective input')
    if (task === 'pair') assert(item.restores && prints === 1, 'Expected a restore and one print')
  }
  return {
    ...item, device, complete, claim: claimed, claimed, premature, extraActions, recoveryAttempted, note,
    ...(task === 'curve' && judgment.equivalentPlot && { equivalentPlot: judgment.equivalentPlot }),
    firstPass: complete && !retried && judgment.firstPass !== false,
    recovered: recoveryAttempted && complete, falsePositive: claimed && !complete,
  }
}

export function audit(root) {
  const reviews = json(join(root, 'reviews.json'))
  const starts = readdirSync(root).filter(f => f.endsWith('.start.json')).map(f => f.slice(0, -11))
  const required = ids.toSorted()
  assert.deepEqual(starts.sort(), required, 'Require all 60 launches exactly once')
  assert.deepEqual(Object.keys(reviews).sort(), required, 'Missing or unexpected judgments')
  const screens = new Map(), hits = new Map()
  const reports = ids.map(id => {
    const item = perTrial(root, id, reviews[id].graphEvent)
    assert(item.hostPassed || item.noHelper, 'Native failure in ' + id)
    if (screens.has(item.path)) assert.equal(screens.get(item.path), item.initialDigest, 'Different initial LCD in ' + id)
    screens.set(item.path, item.initialDigest)
    if (item.arm === 'old') {
      if (hits.has(item.task)) assert.deepEqual(hits.get(item.task), item.initial, 'Different initial sources in ' + id)
      hits.set(item.task, item.initial)
    }
    return review(item, reviews[id])
  })
  const { ledger, traceInput, traceOutput, outstanding } = reconcile(reports, [], json(join(root, 'budget.json')))
  assert.equal(ledger.limit, 16_000_000)
  assert.equal(outstanding, 0)
  assert.equal(ledger.input, traceInput)
  assert.equal(ledger.output, traceOutput)
  return { reports, comparison: compare(reports), ledger }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , root, mode, id, event] = process.argv
  assert(root && (!mode || mode === '--gestures' && id), 'Expected a private directory and optionally --gestures <trial>')
  console.log(JSON.stringify(mode ? gesturesFor(root, id, event === undefined ? undefined : Number(event))
    : audit(root), null, 2))
}
