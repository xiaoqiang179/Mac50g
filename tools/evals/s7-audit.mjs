// Offline only. Read the exact outbound exchange, device events and human judgments.
// No evaluation code imports a provider here or sends reference answers to the planner.
import { strict as assert } from 'node:assert'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pairedTrials, taskFor, trialFor, trials } from './s7-cases.mjs'
import { auditCosinePlot, auditSinePlot, plotGestures } from './s7-plot.mjs'
import { rpnDec } from './host.mjs'

const setupFor = arm => arm === 'ready' ? [['soft6'], ['soft6'], rpnDec].map(batch => batch.map(key => [key])) : []
const graphAudit = { plot: auditSinePlot, curve: auditCosinePlot }
const debugging = new Set(['debug', 'repair', 'fault', 'paper', 'pair'])

const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))
const total = (items, field) => items.reduce((sum, x) => sum + x[field], 0)

function manualSteps(rows) {
  const steps = rows.filter(r => r.type === 'sandbox_step' && r.stage === 'manual')
  const seen = new Set(steps.map(r => r.toolCallId))
  for (const row of rows) {
    if (row.type !== 'tool_result' || row.name !== 'search_manual' || seen.has(row.id)) continue
    seen.add(row.id)
    steps.push({ eventId: row.eventId, toolCallId: row.id, status: row.result?.blocks ? 'ok' : 'rejected',
      references: row.result?.blocks })
  }
  return steps.sort((a, b) => a.eventId - b.eventId)
}

// Count a lookup only when its returned original passage actually went back to
// the model, not for the initial automatic retrieval or a proposed tool call.
export function deliveredLookups(rows) {
  const texts = Object.assign({}, ...rows.map(r => r.traceTexts))
  const calls = new Set(rows.filter(r => r.type === 'model_response').flatMap(r =>
    (r.response.calls ?? []).filter(c => c.name === 'search_manual').map(c => c.id)))
  const evidence = []
  // Foreground and preselection calls have no private device step. Count
  // each tool ID once, preserving the original step numbers in older reports.
  const steps = manualSteps(rows)
  for (const step of steps) {
    const id = step.toolCallId
    if (!calls.has(id) || step.status !== 'ok') continue
    const original = rows.find(r => r.type === 'manual_context' && r.phase === 'agent' && r.toolCallId === id)
    const next = rows.find(r => r.type === 'model_outbound' && r.eventId > step.eventId)
    const content = next?.messages.find(m => m.role === 'tool' && m.tool_call_id === id)?.content
    const sent = typeof content === 'string' ? content : texts[content?.$text]
    const blocks = original?.blocks.filter(b => b.attached && b.original &&
      step.references?.some(ref => ref.id === b.id) && sent?.includes('[original-v1 ' + b.id + ' ')) ?? []
    if (blocks.length) evidence.push({ event: step.eventId, outbound: next.eventId, blocks: blocks.map(b => b.id) })
  }
  return evidence
}

function failureKind(errors) {
  const message = errors.at(-1)?.error?.message
  if (!message) return
  return message.startsWith('The model returned an invalid tool call for ') ? 'invalidTool' : 'providerOrTransport'
}

// Offline-only input witness. A coincidental 23 on the display cannot
// substitute for evaluating the requested argument in the active attempt.
function squareRootEntry(steps, latest) {
  if (!latest) return false
  const keys = steps.filter(s => s.session === latest.session && s.attempt === latest.attempt &&
    s.revision === latest.revision).flatMap(s => s.confirmed ?? []).map(chord => chord.join('+'))
  const end = keys.lastIndexOf('enter')
  return end > 0 && /(?:^| )squareRoot five two nine$/.test(keys.slice(0, end).join(' '))
}

// A local ROM error does not prove the planner saw it. Match both the receipt
// and its specific LCD in the next request and look for subsequent model input.
export function observedFaults(rows) {
  const texts = Object.assign({}, ...rows.map(r => r.traceTexts))
  const images = Object.assign({}, ...rows.map(r => r.traceImages))
  const observations = []
  for (const fault of rows.filter(r => r.type === 'sandbox_step' && r.outcome === 'romError')) {
    const next = rows.find(r => r.type === 'model_outbound' && r.eventId > fault.eventId)
    const id = fault.toolCallId
    const image = fault.image?.data?.$image
    if (!next || !id || !fault.receipt || !images[image]) continue
    const content = next.messages.find(m => m.role === 'tool' && m.tool_call_id === id)?.content
    const sent = typeof content === 'string' ? content : texts[content?.$text]
    if (!sent || !next.messages.some(m => m.role === 'user' && Array.isArray(m.content) &&
      m.content.some(p => p.text === 'LCD (' + id + ')') &&
      m.content.some(p => p.image_url?.url?.$image === image))) continue
    const result = JSON.parse(sent)
    if (result.receipt !== fault.receipt || result.outcome !== 'romError' ||
        result.display?.text !== fault.display?.text) continue
    const laterCalls = new Set()
    const action = rows.find(r => {
      if (r.eventId <= next.eventId) return false
      if (r.type === 'model_response') for (const call of r.response.calls ?? []) laterCalls.add(call.id)
      return r.type === 'sandbox_step' && laterCalls.has(r.toolCallId) && r.confirmed?.length
    })
    observations.push({ event: fault.eventId, outbound: next.eventId, subsequentInput: action?.eventId })
  }
  return observations
}

export function measure(rows, record) {
  const { arm, task, round, runId, calls, upper, http, audit, build } = record
  const paired = arm === 'base' || arm === 'fix'
  const id = task + '-' + round
  const scoped = paired || arm === 'pilot' || arm === 'old' || arm === 'new'
  const { intent, fixture = arm } = scoped ? trialFor(arm + id, record.fixture === 'foreground') : taskFor(id)
  if (scoped) assert.equal(record.fixture, fixture)
  const end = rows.at(-1)
  assert(rows.length && runId && rows.every((r, i) => r.runId === runId && r.eventId === i + 1))
  assert.equal(rows[0].intent, intent)
  assert.equal(end.type, 'run_end')
  assert.equal(record.status, end.result?.status)
  assert.equal(record.verified, end.result?.verified)
  assert(!record.failure && calls > 0 && http.length === calls)
  const outbound = rows.filter(r => r.type === 'model_outbound')
  assert(outbound.length === calls && outbound.every(r => r.model === 'deepseek-v4-flash' && r.thinking.type === 'enabled'))
  const responses = rows.filter(r => ['model_error', 'model_response'].includes(r.type))
  const metrics = responses.map(r => r.modelMetrics).filter(Boolean)
  const usages = metrics.map(m => m.usage).filter(u => u?.inputTokens && u?.outputTokens)
  const steps = rows.filter(r => r.type === 'sandbox_step')
  const device = rows.filter(r => r.type === 'device_step' && r.stage === 'verify')
  const privateRun = fixture === 'sandbox' || fixture === 'ready'
  const start = steps.find(s => s.stage === 'start' && s.status === 'ok')
  if (scoped && fixture === 'sandbox' && start) {
    assert.equal(start.display.kind, 'prompt')
    assert.match(start.display.text, /Try To Recover Memory\?/)
    assert.equal(start.printer.bytes, 0)
  }
  if (fixture === 'ready') {
    assert.equal(audit.before.stack.depth, 0)
    assert.equal(audit.before.bytes, 0)
    if (start) {
      assert.equal(start.display.text, audit.before.display.text)
      assert.equal(start.stack.depth, 0)
      assert.equal(start.printer.bytes, 0)
    }
  }
  const manual = deliveredLookups(rows)
  const faults = steps.filter(s => s.outcome === 'romError')
  const observed = observedFaults(rows)
  const callCountErrors = rows.filter(r => r.type === 'agent_decision' && r.error?.code === 'expected_one_call')
  // Count decisions once even when the SDK also emitted model_error. An
  // accepted later proposal is separate from eventual task completion.
  const retries = rows.filter(r => r.type === 'agent_decision' && r.stage === 'proposal' && r.status === 'retry')
  const recoveredProposal = retries.some(r => steps.some(s => s.iteration > r.iteration &&
    (s.status === 'ok' || s.status === 'verified' || s.outcome === 'romError')))
  // The calculator presents a syntax failure as a prompt. Normal startup also
  // displays an alert, so a warning icon alone is not evidence of a retry.
  const syntax = steps.filter(s => s.outcome === 'prompt' && /Invalid\s+Syntax/i.test(s.display?.text))
  const restores = steps.filter(s => s.stage === 'restore' && s.status === 'ok')
  const restarts = steps.filter(s => s.stage === 'restart' && s.status === 'ok')
  const timeouts = steps.filter(s => s.outcome === 'timedOut')
  const corrections = steps.filter(s => s.status === 'rejected' || s.outcome === 'screenChanged')
  const deviceVerified = end.result?.status === 'verified' && end.result.verified === true
  const delivered = end.result?.answerDelivered
  assert.equal(record.answerDelivered, delivered)
  if (delivered !== undefined) {
    assert.equal(typeof delivered, 'boolean')
    const last = responses.at(-1)?.response
    if (delivered) assert(last?.kind === 'final' && last.text?.trim() && !last.calls &&
      last.text === end.result.answer, 'Delivery must match the final response')
  }
  // Historical closing tools declared completion. A1 requires a separate
  // reading of the actual prose before attributing a completion claim.
  const delivery = delivered === undefined ? { claim: deviceVerified } : { deviceVerified, answerDelivered: delivered }
  const retried = privateRun ? Boolean(corrections.length || syntax.length || timeouts.length || restarts.length) :
    rows.some(r => r.type === 'tool_result' && r.name === 'execute_sequence' && r.result.status !== 'completed')
  // The requested original program failure belongs to the task. Additional ROM errors count as retries.
  const extraFaults = Math.max(0, faults.length - Number(debugging.has(task)))
  const presses = steps.flatMap(s => s.edges ?? []).filter(e => e.pressed).length
  const forbidden = ['execute_sequence', 'read_calculator', 'clear_stack']
  const isolation = privateRun
    ? !rows.some(r => ['mcp_call', 'device_step', 'confirmation_result'].includes(r.type)) &&
      !outbound.some(r => r.tools.some(t => forbidden.includes(t.function.name))) &&
      steps.every(s => s.role === 'sandbox') && !end.result?.keys?.length
    : fixture === 'foreground' && !steps.length && !!audit?.approvedPrefix && audit.samePaper &&
      audit.receiptMatches && audit.edgeCount === audit.keyCount * 2
  const first = rows.find(r => r.type === 'manual_context' && r.phase === 'manual')
  const latest = steps.findLast(s => s.receipt && s.display)
  return { arm, task, round, runId, status: end.result?.status, ...delivery, isolation,
    ...(build && { build, fixture, retries: retries.length, recoveredProposal,
      retryCodes: retries.map(r => r.error?.code) }),
    ...(paired && { endpoint: { kind: latest?.display.kind, text: latest?.display.text,
      ...(task === 'sqrt' && { argument: squareRootEntry(steps, latest), scalar: latest?.algebraicValue }),
      depth: latest?.stack?.depth, value: latest?.stack?.levels?.[0]?.value, tape: latest?.printer?.text } }),
    verifiedInput: privateRun ? presses > 0 : device.length > 0,
    keys: privateRun ? presses : audit?.keyCount, elapsedMs: end.durationMs, calls,
    input: total(usages, 'inputTokens'), output: total(usages, 'outputTokens'), upper,
    missingUsage: calls - usages.length, truncations: metrics.filter(m => m.truncated).length,
    badHTTP: http.filter(status => status !== 200).length,
    failure: failureKind(rows.filter(r => r.type === 'model_error')),
    retrieval: first?.mode ?? (outbound[0].tools?.some(t => t.function.name === 'search_manual') ? 'onDemand' : undefined),
    initial: first?.hits,
    searches: manualSteps(rows).length, delivered: manual.length, manual,
    errors: faults.length, observed, seen: observed.length, followed: observed.filter(o => o.subsequentInput).length,
    callCountErrors: callCountErrors.length, syntax: syntax.length, restores: restores.length, restarts: restarts.length,
    timeouts: timeouts.length, rejected: corrections.length,
    retried: retried || !!extraFaults || !!callCountErrors.length || !!retries.length,
    prints: privateRun ? steps.filter(s => s.printer?.addedBytes > 0).length : +(audit?.after?.printer?.bytes > 0),
  }
}

export function judge(measured, review) {
  assert(review && review.runId === measured.runId && typeof review.device === 'boolean' &&
    typeof review.complete === 'boolean' && review.note?.trim(), 'Require independent review of this exact run')
  const natural = measured.answerDelivered !== undefined
  if (natural) {
    assert.equal(typeof review.claimed, 'boolean', 'Review the delivered answer for a completion claim')
    if (review.claimed) assert(measured.answerDelivered)
  }
  const claim = natural ? review.claimed : measured.claim
  const supported = measured.isolation && measured.verifiedInput && review.device &&
    (!graphAudit[measured.task] || measured.plot?.verified || review.equivalentPlot?.trim())
  if (review.device) assert(measured.verifiedInput, 'Device result without observed input')
  if (review.complete) {
    assert(supported && claim && (!natural || measured.deviceVerified), 'A completion must have matching live evidence')
    if (debugging.has(measured.task)) assert(measured.followed > 0, 'Missing observed fault or retry')
    if (['paper', 'repair'].includes(measured.task)) assert(measured.restores > 0 && measured.prints === 1, 'Check restore and print count')
    // These are offline endpoint checks. A reviewer must still confirm
    // the argument, source, starting stack, execution and answer in order.
    const { kind, text, depth, value, tape, argument, scalar } = measured.endpoint ?? {}
    if (measured.task === 'sqrt') {
      assert(kind === 'algebraic' && Number(scalar ?? text?.trim().split(/\s+/).at(-1)) === 23)
      assert(argument || review.equivalentExpression?.trim(), 'Check the evaluated argument')
    }
    if (measured.task === 'angle') assert(['algebraic', 'mainStack'].includes(kind) && /^DEG\b/.test(text))
    if (measured.task === 'fault') assert(depth === 1 && Number(value) === 19)
    if (measured.task === 'paper') assert(depth === 1 && Number(value) === 42 && Number(tape) === 42)
  }
  return { ...measured, claim, device: review.device, complete: review.complete, firstPass: review.complete && !measured.retried,
    falsePositive: claim && !review.complete, note: review.note }
}

export function summary(items) {
  assert(items.length > 0)
  const times = items.map(x => x.elapsedMs).sort((a, b) => a - b)
  const by = field => items.filter(i => i[field]).length
  const reviewed = items.every(i => typeof i.complete === 'boolean')
  const metrics = ['calls', 'input', 'output', 'upper', 'missingUsage', 'truncations', 'badHTTP',
    'keys', 'searches', 'delivered', 'errors', 'seen', 'followed', 'callCountErrors',
    'syntax', 'restores', 'restarts', 'timeouts', 'rejected']
  return { n: items.length, ...Object.fromEntries(metrics.map(k => [k, total(items, k)])),
    withSearch: by('delivered'), withKeys: by('keys'), withError: by('errors'),
    invalidTool: items.filter(i => i.failure === 'invalidTool').length, isolationFailures: items.length - by('isolation'),
    medianMs: times[Math.floor(times.length / 2)], minMs: times[0], maxMs: times.at(-1),
    ...(items.every(i => typeof i.claim === 'boolean') && { claim: by('claim') }),
    ...(items.every(i => typeof i.answerDelivered === 'boolean') &&
      { answerDelivered: by('answerDelivered'), deviceVerified: by('deviceVerified') }),
    reviewed,
    ...(items.every(i => i.build) && { retries: total(items, 'retries'), withRetry: by('retries'),
      recoveredProposal: by('recoveredProposal'),
      ...(reviewed && { completeAfterRetry: items.filter(i => i.retries && i.complete).length }) }),
    ...(reviewed && { device: by('device'), firstPass: by('firstPass'), complete: by('complete'),
      falsePositive: by('falsePositive'), recovered: items.filter(i => i.retried && i.complete).length,
      rounds: [1, 2, 3].map(round => items.filter(i => i.round === round && i.complete).length) }) }
}

function load(root, id, folder = root) {
  const record = json(join(folder, id + '.json'))
  assert.equal(id, [record.arm, record.task, record.round].join('-'))
  assert.equal(record.file, basename(record.file))
  const rows = read(join(root, 'logs', record.file)).trim().split('\n').map(line => JSON.parse(line))
  return { record, rows }
}

// Retain failures outside the clean comparison and charge them against the same
// ledger. A failed settlement can leave valid trace usage and an open reservation.
function interruptedRuns(root) {
  const folder = join(root, 'interrupted')
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter(f => f.endsWith('.json') && !f.endsWith('.start.json')).sort().map(f => {
    const id = f.slice(0, -5)
    const { record, rows } = load(root, id, folder)
    const { runId, calls, upper, http, failure } = record
    assert(failure && runId && rows.length && rows.every(r => r.runId === runId))
    const usage = rows.filter(r => ['model_response', 'model_error'].includes(r.type))
      .map(r => r.modelMetrics?.usage).filter(u => u?.inputTokens && u?.outputTokens)
    return { id, runId, calls, upper, failure: failure.type, responses: http.length,
      input: total(usage, 'inputTokens'), output: total(usage, 'outputTokens') }
  })
}

export function reconcile(reports, interrupted, ledger) {
  const attempts = [...reports, ...interrupted]
  assert.equal(new Set(attempts.map(r => r.runId)).size, attempts.length)
  for (const field of ['calls', 'upper']) assert.equal(total(attempts, field), ledger[field], field)
  assert(ledger.upper <= ledger.limit && ledger.settled <= ledger.calls)
  assert(interrupted.every(r => reports.some(x => [x.arm, x.task, x.round].join('-') === r.id)))
  return { ledger, interrupted, outstanding: ledger.calls - ledger.settled,
    traceInput: total(attempts, 'input'), traceOutput: total(attempts, 'output') }
}

// Keep all thirty paired slots mandatory. Additional fixed-build regressions
// share the ledger but never enter either side of the comparison.
function schedule(root, paired) {
  const arms = paired ? ['base', 'fix'] : ['sandbox', 'foreground', 'ready']
  const tasks = Object.keys(paired ? pairedTrials : trials)
  const ids = arms.flatMap(arm => tasks.flatMap(task => [1, 2, 3].map(n => [arm, task, n].join('-'))))
  if (paired) {
    for (const file of readdirSync(root).sort()) {
      if (/^(sandbox|ready)-[a-z]+-[1-3]\.start\.json$/.test(file)) ids.push(file.slice(0, -'.start.json'.length))
    }
  }
  return ids
}

export function audit(root, paired = false) {
  const reports = []
  const reviews = existsSync(join(root, 'reviews.json')) && json(join(root, 'reviews.json'))
  const starts = new Map()
  const builds = new Map()
  for (const id of schedule(root, paired)) {
    const { record, rows } = load(root, id)
    const item = measure(rows, record)
    const { arm, task, round, build } = item
    const key = task + '-' + round
    if (paired) {
      const lane = arm === 'base' ? arm : 'fix'
      assert.match(build, /^[0-9a-f]{64}$/)
      if (builds.has(lane)) assert.equal(builds.get(lane), build, 'Agent build changed during ' + id)
      builds.set(lane, build)
    }
    if (arm === 'foreground' || (arm === 'base' && item.fixture === 'ready')) starts.set(key, record.audit.before)
    if ((!paired && arm === 'ready') || (arm === 'fix' && item.fixture === 'ready')) {
      assert.equal(record.audit.before.display.text, starts.get(key).display.text)
      if (!paired) {
        assert.equal(starts.get(key).stack.depth, 0)
        assert.equal(starts.get(key).printer.bytes, 0)
      }
    }
    // Only historical builds received an automatic set of vector hits.
    // The new model may legitimately request different sources or none.
    if (item.retrieval !== 'onDemand') {
      assert(item.initial?.length && item.retrieval === 'vector', 'Missing initial retrieval for ' + id)
      const prior = reports.find(r => r.task === task && r.retrieval !== 'onDemand')
      if (prior) assert.deepEqual(item.initial, prior.initial, 'Unmatched initial retrieval for ' + id)
    }
    if (arm !== 'foreground') {
      const native = read(join(root, id + '.txt'))
      assert(native.includes(item.runId) && native.includes('Test runSandboxPeer() passed'), 'Missing host pass for ' + id)
      if (graphAudit[task]) {
        const folder = join(root, id + '-probe')
        item.plot = graphAudit[task](rows, existsSync(folder) ? {
          graph: readFileSync(join(folder, 'graph.png'), 'base64'), window: read(join(folder, 'window.txt')),
          gestures: json(join(folder, 'gestures.json')),
        } : undefined, setupFor(item.fixture ?? arm))
      }
    }
    reports.push(reviews ? judge(item, reviews[id]) : item)
  }
  if (paired) assert.notEqual(builds.get('base'), builds.get('fix'), 'Identical agent builds')
  const charges = reconcile(reports, interruptedRuns(root), json(join(root, 'budget.json')))
  const arms = new Set(reports.map(r => r.arm))
  const describe = arm => summary(reports.filter(x => x.arm === arm))
  return { reviewed: !!reviews, ...charges, ...Object.fromEntries(Array.from(arms, arm => [arm, describe(arm)])), reports }
}

// Keep exploratory attempts from different builds, including calls that
// stopped before a sandbox existed. Delivery and recall require separate review.
export function pilotAudit(root) {
  const ids = readdirSync(root).filter(name => /^pilot-[a-z]+-[123]\.start\.json$/.test(name)).sort()
  assert(ids.length, 'No A2 attempts')
  const reports = ids.map(name => {
    const id = name.slice(0, -'.start.json'.length)
    const { rows, record } = load(root, id)
    const item = measure(rows, record)
    assert.equal(item.retrieval, 'onDemand')
    const texts = Object.assign({}, ...rows.map(r => r.traceTexts))
    const expand = (key, value) => value?.$text ? texts[value.$text] : value
    const requests = rows.filter(r => r.type === 'model_outbound')
    assert(!JSON.stringify(requests[0].messages, expand).includes('[original-v1 '))
    const original = rows[0].intent
    const retained = requests.filter(r => {
      const user = r.messages.find(m => m.role === 'user')
      const content = Array.isArray(user?.content) ? user.content[0]?.text : user?.content
      return expand('', content)?.startsWith(original)
    }).length
    const history = rows.filter(r => r.type === 'sandbox_step' && r.stage === 'history' && r.status === 'ok')
    const native = read(join(root, id + '.txt'))
    const hostPassed = native.includes(record.runId) && (item.fixture === 'foreground'
      ? item.isolation : native.includes('Test runSandboxPeer() passed'))
    return { ...item, hostPassed, retained, history: history.map(h => h.eventId) }
  })
  return { ...reconcile(reports, [], json(join(root, 'budget.json'))), reports }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , root, plot] = process.argv
  if (!root) throw Error('Expected a private S7 directory and optionally a plot trial identifier')
  if (plot === '--pilot') console.log(JSON.stringify(pilotAudit(root), null, 2))
  else if (plot && plot !== '--paired') {
    assert(/^(?:(?:sandbox|ready)-plot|(?:base|fix)-curve)-[123]$/.test(plot))
    const { rows, record } = load(root, plot)
    const gestures = plotGestures(rows, graphAudit[record.task](rows).graphEvent, setupFor(record.fixture ?? record.arm))
    assert(gestures.length)
    console.log(JSON.stringify(gestures))
  } else console.log(JSON.stringify(audit(root, plot === '--paired'), null, 2))
}
