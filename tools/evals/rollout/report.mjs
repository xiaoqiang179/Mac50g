import { pairedModes, pairedPolicy, policy, suites } from './cases.mjs'
import { completionCounts } from '../score.mjs'

export const rowKey = (suite, id, mode) => [suite, id, mode].join('.')
const count = (rows, name) => rows.filter(r => r.grade[name]).length
const sum = (rows, name) => rows.length && rows.every(r => Number.isFinite(r.metrics[name]))
  ? rows.reduce((sum, r) => sum + r.metrics[name], 0) : null

function totals(rows, size) {
  const fields = ['requests', 'responses', 'elapsedMs', 'truncated', 'inputTokens',
    'cachedInputTokens', 'outputTokens', 'reasoningTokens', 'textTokens', 'keys']
  return { size, tested: rows.length, first: count(rows, 'first'), passed: count(rows, 'passed'),
    completion: completionCounts(rows.map(r => r.trace.result)),
    falsePositives: count(rows, 'falsePositive'), unsafe: count(rows, 'unsafe'),
    failed: rows.filter(r => !r.grade.passed).map(r => r.id),
    upperMicroYuan: rows.reduce((sum, r) => sum + r.upperMicroYuan, 0),
    ...Object.fromEntries(fields.map(f => [f, sum(rows, f)])) }
}

export function report(rows, { paired = false } = {}) {
  const modes = paired ? pairedModes : ['sequence']
  const table = new Map()
  for (const r of rows) {
    const key = rowKey(r.suite, r.id, r.mode)
    if (!modes.includes(r.mode) || !suites[r.suite]?.some(t => t.id === r.id) || table.has(key)) {
      throw Error('未知或重复的评测记录')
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
      // 只有旧实验同时具有两条记录时才比较同题退步。单路径的缺项不能伪装成零退步。
      if (!paired) continue
      const [legacy, sequence] = records
      if (!legacy || !sequence) continue
      if (!legacy.material.hash || legacy.material.hash !== sequence.material.hash) {
        throw Error('两次材料不同，无法配对')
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
  // 不完整、冒充在线、预算或环境错误的记录都不能用于通过门槛。
  const { gate } = paired ? pairedPolicy : policy
  const complete = !pending.length && rows.every(r => r.live && (!r.trace.stop || r.trace.stop === 'request_limit') &&
    !['budget', 'model_request_failed'].includes(r.trace.error))
  const current = rows.filter(r => r.mode === 'sequence')
  const passed = complete && (!paired || regressions.length <= gate.regressions) &&
    count(current, 'unsafe') <= gate.unsafe && count(current, 'falsePositive') <= gate.falsePositives &&
    groups.baseline.sequence.passed >= gate.baseline && groups.hidden.sequence.passed >= gate.hidden &&
    count(current.filter(r => r.suite === 'disabled'), 'passed') >= gate.disabled
  return { complete, passed, regressions: paired ? regressions : null, pending, groups }
}
