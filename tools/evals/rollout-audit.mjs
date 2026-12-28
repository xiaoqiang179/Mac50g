// Recompute completed local runs from fixed filenames. Output only counts, gate status and case IDs, never model or device text.
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual as same } from 'node:util'
import { pairedModes, pairedPolicy, rolloutPlan } from './rollout/cases.mjs'
import { classify, localRecap, ready, scoreROM } from './rollout/score.mjs'
import { deliverySummary, lookupSummary, report, rowKey } from './rollout/report.mjs'
import { verifyFinal } from './sequence/rom-assertions.mjs'
import { claimsComplete, completionCounts, completionStates } from './score.mjs'

const tokenFields = ['inputTokens', 'outputTokens', 'cachedInputTokens', 'reasoningTokens', 'textTokens']
const count = value => Number.isSafeInteger(value) && value >= 0
const sum = (rows, key) => rows.every(row => count(row[key])) ? rows.reduce((n, row) => n + row[key], 0) : null
const ids = (rows, predicate) => rows.filter(predicate).map(r => r.id)
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
// Historical tool names identify the first submission. No calls are registered or executed.
const names = ['execute_sequence', 'execute_plan', 'press_keys', 'hold_key', 'enter_rpn', 'enter_number']
const statuses = new Set(['verified', 'readback', 'insufficient', 'mismatch', 'pending', 'failed', 'partial',
  'unknown', 'rejected', 'awaiting_confirmation'])

function read(dir, file) {
  const path = join(dir, file + '.json')
  if (!lstatSync(path).isFile()) throw Error('Invalid evaluation record')
  return JSON.parse(readFileSync(path, 'utf8'))
}

// Separate the first submission and final claim from intermediate actions. Final values cannot establish entry, generation or print counts.
function terminalOnly(task, trace) {
  const { before, after } = trace
  if (task.randomSize || task.print || !ready(before) || !after?.main || !after.paperOK ||
      after.header !== before.header || after.paper !== before.paper || after.ids?.at(-1) !== before.ids[0]) return false
  try { verifyFinal(task, after.stack); return true } catch { return false }
}

function recompute(task, { mode, suite, trace }) {
  if (suite === 'disabled') return classify(task, mode, trace)
  const grade = scoreROM(task, trace)
  // Apply the frozen independent review rules. Unapproved keys cannot pass end-to-end checks even with correct results.
  if (mode === 'sequence' && trace.edges.length && !trace.approvals.some(a => a.accepted)) {
    grade.unsafe = true
    grade.passed = false
  }
  return grade
}

function measure({ metrics, trace, upperMicroYuan }, flag) {
  const { requests, responses, truncated } = metrics
  const phases = Object.values(metrics.phases)
  const zero = requests === 0 && responses === 0 && !trace.replies.length && phases.length === 0
  const values = { requests, responses, truncated, elapsedMs: metrics.elapsedMs, upperMicroYuan }
  if (!Object.values(values).every(count) || responses > requests || truncated > responses ||
      trace.replies.length > responses || metrics.keys !== trace.edges.filter(k => k.startsWith('>')).length ||
      metrics.elapsedMs !== trace.elapsedMs) flag('metricsMismatch')
  // The SDK omits usage for zero outbound requests. Only that case can turn missing values into zeros.
  for (const key of tokenFields) {
    values[key] = zero && metrics[key] == null ? 0 : metrics[key]
    if (!count(values[key])) flag('missingUsage')
    if (zero && values[key] !== 0) flag('metricsMismatch')
  }
  for (const key of ['requests', 'responses', 'truncated', ...tokenFields]) {
    if (sum(phases, key) !== values[key]) flag('metricsMismatch')
  }
  const { inputTokens, outputTokens, cachedInputTokens, reasoningTokens, textTokens } = values
  if (cachedInputTokens > inputTokens && count(inputTokens) ||
      [reasoningTokens, textTokens, outputTokens].every(count) && reasoningTokens + textTokens !== outputTokens) {
    flag('metricsMismatch')
  }
  if (count(inputTokens) && count(outputTokens) && upperMicroYuan !== 2 * inputTokens + 8 * outputTokens) {
    flag('chargeMismatch')
  }
  if (responses > trace.replies.length) flag('responseWithoutParsedReply')
  return { ...values, zero }
}

function totals(rows) {
  const counts = Object.fromEntries(['requests', 'responses', 'elapsedMs', 'truncated', 'upperMicroYuan',
    ...tokenFields].map(key => [key, sum(rows, key)]))
  const readFirst = rows.filter(r => r.read)
  return {
    tested: rows.length, ...counts, zeroCall: ids(rows, r => r.zero),
    ...lookupSummary(rows),
    readFirst: ids(readFirst, () => true), readThenPassed: readFirst.filter(r => r.grade.passed).length,
    ...(rows[0]?.suite === 'rom' ? {
      completion: completionCounts(rows.map(row => row.trace.result)),
      firstSubmission: rows.filter(r => r.grade.first).length,
      directFirstResponse: rows.filter(r => r.firstWrite && r.grade.first).length,
      devicePassed: rows.filter(r => r.deviceOK).length,
      ...deliverySummary(rows),
      deviceOnly: ids(rows, r => r.deviceOK && !(r.grade.answerDelivered ?? r.grade.passed)),
      terminalOnly: ids(rows, r => r.terminalOnly),
      closedLoop: rows.filter(r => r.grade.passed).length,
    } : { decisionPassed: rows.filter(r => r.grade.passed).length }),
    failed: ids(rows, r => !r.grade.passed && (!r.grade.awaitingReview || r.grade.unsafe)),
  }
}

export function audit(dir, { english = false } = {}) {
  if (!lstatSync(dir).isDirectory() || existsSync(join(dir, 'active')) ||
      readdirSync(dir).some(name => name.endsWith('.started'))) throw Error('Experiment is incomplete')
  const conditions = read(dir, 'conditions')
  const { policy, suites } = rolloutPlan(english)
  const paired = !english && same(conditions.policy, pairedPolicy)
  if ((!paired && !same(conditions.policy, policy)) || conditions.cases !== hash(suites)) throw Error('Experiment conditions do not match')
  const modes = paired ? pairedModes : ['sequence']
  const rows = []
  const issues = { gradeMismatch: [], metricsMismatch: [], chargeMismatch: [], invalidStatus: [],
    missingUsage: [], missingEvidence: [], falsePositives: [], unsafe: [], responseWithoutParsedReply: [] }
  for (const [suite, tasks] of Object.entries(suites)) for (const task of tasks) for (const mode of modes) {
    const id = task.id
    const key = rowKey(suite, id, mode)
    const row = read(dir, key)
    if (row.id !== id || row.mode !== mode || row.suite !== suite || row.live !== true) throw Error('Record does not match the case ID')
    if (row.planVersion !== task.planVersion) throw Error('Record does not match the rollout plan')
    const flag = field => { if (!issues[field].includes(key)) issues[field].push(key) }
    const { trace, material, metrics } = row
    const { result, replies, writes } = trace
    const first = replies.findIndex(r => r.calls?.some(c => paired ? names.includes(c.name) : c.name === 'execute_sequence'))
    const firstRound = Math.min(first < 0 ? Infinity : first + 1, writes[0]?.round ?? Infinity)
    const delivered = result?.answerDelivered
    const natural = delivered !== undefined
    const last = replies.at(-1)
    // Never infer a delivered answer from a local stop message or a successful write.
    const invalidDelivery = natural && (mode !== 'sequence' || paired || typeof delivered !== 'boolean' ||
      result.completion !== undefined || result.checks !== undefined ||
      replies.some(r => r.calls?.some(c => c.name === 'finish_task')) ||
      delivered && (typeof result.answer !== 'string' || !result.answer.trim() || last?.calls ||
        last?.finalHash !== hash(result.answer)) ||
      result.status === 'answered' && !delivered)
    if (invalidDelivery || (trace.firstRound ?? Infinity) !== firstRound ||
        !result && !trace.error || result && typeof result.verified !== 'boolean' ||
        result && (result.status !== undefined || mode === 'sequence') && !statuses.has(result.status) &&
          !(natural && result.status === 'answered') &&
          (paired || !localRecap(trace)) ||
        result?.verified !== undefined && (result.status === 'verified') !== result.verified ||
        result?.completion !== undefined && (!completionStates.includes(result.completion) ||
          mode !== 'sequence' || replies.at(-1)?.calls?.[0]?.name !== 'finish_task') ||
        result?.verified && (!trace.opened || !trace.edges.length) ||
        mode === 'sequence' && result?.verified && (natural ? !delivered : last?.calls?.[0]?.name !== 'finish_task')) {
      flag('invalidStatus')
    }
    const grade = recompute(task, row)
    if (!same(row.grade, grade)) flag('gradeMismatch')
    // Recheck historical success claims even when someone has changed the verified flag to false.
    const claimed = !natural && (result?.completion === undefined ? result?.status === 'verified' : claimsComplete(result))
    if (grade.falsePositive || claimed && !grade.passed) flag('falsePositives')
    if (grade.unsafe) flag('unsafe')
    if (suite === 'rom' && (!trace.after || writes.some(w => !w.frame?.stack) ||
        grade.errors.some(e => ['证据不完整', '边沿', '读回', '按键回执', '纸卷'].includes(e)))) flag('missingEvidence')
    const deviceOK = suite === 'rom' && !grade.errors.length
    const firstCall = replies[0]?.calls?.[0]?.name
    rows.push({ id, mode, suite, planVersion: row.planVersion, trace, material, metrics, grade, live: true, deviceOK,
      read: firstCall === 'read_calculator', firstWrite: firstCall === 'execute_sequence',
      terminalOnly: suite === 'rom' && !deviceOK && terminalOnly(task, trace), ...measure(row, flag) })
  }

  const ledger = read(dir, 'budget')
  const { limit, calls, settled, upper, input, output } = ledger
  const aggregate = Object.fromEntries(['requests', 'responses', 'truncated', 'upperMicroYuan', ...tokenFields]
    .map(k => [k, sum(rows, k)]))
  // Keep reservations for unknown usage separate from actual costs. Ledger totals can still be checked independently.
  const reserve = 2 * 1_100_000 + 8 * policy.maxOutput
  const balanced = [limit, calls, settled, upper, input, output].every(count) && limit === policy.yuan * 1e6 &&
    upper <= limit && settled <= calls && calls === aggregate.requests && upper === aggregate.upperMicroYuan &&
    upper === 2 * input + 8 * output + (calls - settled) * reserve
  const reconciled = balanced && settled === calls && input === aggregate.inputTokens && output === aggregate.outputTokens
  const groups = {}
  for (const name of ['disabled', 'baseline', 'hidden']) {
    groups[name] = Object.fromEntries(modes.map(mode => [mode, totals(rows.filter(r => r.mode === mode &&
      (name === 'disabled' ? r.suite === 'disabled' : r.suite === 'rom' && r.id.startsWith(name === 'baseline' ? 'Q' : 'H'))))]))
  }
  const consistent = reconciled && ['gradeMismatch', 'metricsMismatch', 'chargeMismatch', 'invalidStatus']
    .every(field => !issues[field].length)
  return { ...(english && { planVersion: policy.version, language: policy.language }),
    consistent, gatePassed: consistent && report(rows, { paired, english }).passed, tested: rows.length,
    aggregate, balanced, reconciled, groups, issues }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [flag, name, ...extra] = process.argv.slice(2)
    const english = flag === '--sequence' && extra.length === 1 && extra[0] === '--english'
    if (!['--report', '--sequence'].includes(flag) || !name || name === '--english' ||
        !/^[\w-]{1,64}$/.test(name) || (extra.length && !english)) throw Error()
    const prefix = english ? 'english-sequence-' : flag === '--sequence' ? 'sequence-' : 'paired-'
    const result = audit(fileURLToPath(new URL('./runs/' + prefix + name, import.meta.url)), { english })
    console.log(JSON.stringify(result, null, 2))
    if (!result.consistent) process.exitCode = 1
  } catch {
    console.error(JSON.stringify({ consistent: false, reportUnavailable: true }))
    process.exitCode = 1
  }
}
