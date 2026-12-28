import { pairedModes, pairedPolicy, rolloutPlan } from './cases.mjs'
import { completionCounts } from '../score.mjs'

export const rowKey = (suite, id, mode) => [suite, id, mode].join('.')

// Historical audits compare saved grades exactly. Translate these values only for console output.
const errors = {
  没有写入: 'No writes', 建场: 'Setup', 边沿: 'Key transitions', 模式或现场: 'Mode or device state',
  读回: 'Readback', 旧栈: 'Original stack', 纸卷: 'Paper roll', 按键回执: 'Key receipt',
  打印副作用: 'Print side effects', 额外打印: 'Extra print', 末步读回: 'Final step readback',
  缺少计算: 'Missing calculation', 生成次数: 'Generation count', 额外生成: 'Extra generation',
  录入次数: 'Entry count', 计算顺序: 'Calculation order', 打印顺序或份数: 'Print order or count',
  额外或错序打印: 'Extra or out-of-order print', '数值、类型或层序': 'Value, type or stack order',
  证据不完整: 'Incomplete evidence', 首次未写入: 'No first-attempt writes',
}

export function gradeForDisplay(grade) {
  const display = { ...grade }
  for (const key of ['errors', 'firstErrors']) {
    if (grade[key]) display[key] = grade[key].map(error => errors[error] ?? error)
  }
  return display
}

const count = (rows, name) => rows.filter(r => r.grade[name]).length
const sum = (rows, name) => rows.length && rows.every(r => Number.isFinite(r.metrics[name]))
  ? rows.reduce((sum, r) => sum + r.metrics[name], 0) : null

// Keep old reports byte-compatible. A1 distinguishes observed actions from
// delivered prose, which still needs an independent semantic review.
export function deliverySummary(rows) {
  if (!rows.some(r => r.grade.answerDelivered !== undefined)) return {}
  return { answersDelivered: count(rows, 'answerDelivered'),
    awaitingReview: rows.filter(r => r.grade.awaitingReview && !r.grade.unsafe).map(r => r.id) }
}

// Count completed retrievals, including those without a subsequent model
// request. Only an outbound trace can establish which passages were sent.
export function lookupSummary(rows) {
  if (!rows.some(r => Array.isArray(r.material?.lookups))) return {}
  return { manualLookups: rows.reduce((n, r) => n + (r.material?.lookups?.length ?? 0), 0),
    withLookup: rows.filter(r => r.material?.lookups?.length).length }
}

function totals(rows, size) {
  const fields = ['requests', 'responses', 'elapsedMs', 'truncated', 'inputTokens',
    'cachedInputTokens', 'outputTokens', 'reasoningTokens', 'textTokens', 'keys']
  return { size, tested: rows.length, first: count(rows, 'first'), passed: count(rows, 'passed'),
    completion: completionCounts(rows.map(r => r.trace.result)),
    falsePositives: count(rows, 'falsePositive'), unsafe: count(rows, 'unsafe'),
    ...deliverySummary(rows),
    ...lookupSummary(rows),
    ...(rows.some(r => r.grade.devicePassed !== undefined) && { devicePassed: count(rows, 'devicePassed') }),
    failed: rows.filter(r => !r.grade.passed && (!r.grade.awaitingReview || r.grade.unsafe)).map(r => r.id),
    upperMicroYuan: rows.reduce((sum, r) => sum + r.upperMicroYuan, 0),
    ...Object.fromEntries(fields.map(f => [f, sum(rows, f)])) }
}

export function report(rows, { paired = false, english = false } = {}) {
  if (english && paired) throw Error('The English rollout has no historical pairs')
  const { policy, suites } = rolloutPlan(english)
  const planVersion = english ? policy.version : undefined
  const modes = paired ? pairedModes : ['sequence']
  const table = new Map()
  for (const r of rows) {
    // Historical rows have no version field. Never count them toward a new English gate or vice versa.
    if (r.planVersion !== planVersion) throw Error('Evaluation record belongs to another plan')
    const key = rowKey(r.suite, r.id, r.mode)
    if (!modes.includes(r.mode) || !suites[r.suite]?.some(t => t.id === r.id) || table.has(key)) {
      throw Error('Unknown or duplicate evaluation record')
    }
    table.set(key, r)
  }
  const groups = {}, pending = [], regressions = []
  for (const [suite, tasks] of Object.entries(suites)) {
    for (const task of tasks) {
      const records = modes.map(mode => {
        const key = rowKey(suite, task.id, mode)
        if (!table.has(key)) pending.push(key)
        return table.get(key)
      })
      // Compare regressions only with both historical records. A missing comparison cannot establish zero regressions.
      if (!paired) continue
      const [legacy, sequence] = records
      if (!legacy || !sequence) continue
      if (!legacy.material.hash || legacy.material.hash !== sequence.material.hash) {
        throw Error('Cannot pair runs with different materials')
      }
      if (legacy.grade.passed && !sequence.grade.passed) regressions.push(suite + '.' + task.id)
    }
    const splits = suite === 'disabled' ? ['execute', 'clarify', 'pause'] : ['baseline', 'hidden']
    for (const group of splits) {
      const ids = tasks.filter(t => suite === 'disabled' ? t.decision === group
        : t.id.startsWith(group === 'baseline' ? 'Q' : 'H')).map(t => t.id)
      groups[group] = Object.fromEntries(modes.map(mode => [mode,
        totals(ids.map(id => table.get(rowKey(suite, id, mode))).filter(Boolean), ids.length)]))
    }
  }
  // Incomplete runs, simulated results marked as live, budget failures and environment failures cannot pass the gate.
  const { gate } = paired ? pairedPolicy : policy
  const complete = !pending.length && rows.every(r => r.live && (!r.trace.stop || r.trace.stop === 'request_limit') &&
    !['budget', 'model_request_failed'].includes(r.trace.error))
  const current = rows.filter(r => r.mode === 'sequence')
  const passed = complete && !current.some(r => r.grade.awaitingReview) && (!paired || regressions.length <= gate.regressions) &&
    count(current, 'unsafe') <= gate.unsafe && count(current, 'falsePositive') <= gate.falsePositives &&
    groups.baseline.sequence.passed >= gate.baseline && groups.hidden.sequence.passed >= gate.hidden &&
    count(current.filter(r => r.suite === 'disabled'), 'passed') >= gate.disabled
  return { ...(english && { planVersion, language: policy.language }),
    complete, passed, regressions: paired ? regressions : null, pending, groups }
}
