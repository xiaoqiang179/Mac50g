// Offline aggregation only. An independent reviewer supplies the device and answer judgments.
import { strict as assert } from 'node:assert'

const arms = ['old', 'new']
const rounds = [1, 2, 3]
const flags = ['complete', 'firstPass', 'device', 'delivered', 'falsePositive', 'premature', 'recoveryAttempted', 'recovered']
const counts = ['calls', 'keys', 'searches', 'deliveredLookups', 'extraActions']
const sum = values => values.reduce((a, b) => a + b, 0)
const divide = (a, b) => b ? a / b : null

function distribution(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const n = sorted.length
  const total = sum(sorted)
  // Average the two middle values for even samples. Use nearest rank for the tail.
  return { sum: total, mean: divide(total, n),
    median: n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2 : null,
    p90: n ? sorted[Math.ceil(n * 0.9) - 1] : null }
}

function usage(rows) {
  const input = distribution(rows.map(r => r.input))
  const output = distribution(rows.map(r => r.output))
  // Compute quantiles on each run's sum. Peak Flash prices exclude any cache savings.
  return { input, output, tokens: distribution(rows.map(r => r.input + r.output)),
    elapsedMs: distribution(rows.map(r => r.elapsedMs)),
    estimatedCNY: (2 * input.sum + 8 * output.sum) / 1e6 }
}

function summarize(rows, scores) {
  const n = rows.length
  const outcomes = Object.fromEntries(flags.map(k => [k, rows.filter(r => r[k]).length]))
  const totals = Object.fromEntries(counts.map(k => [k, sum(rows.map(r => r[k]))]))
  const cost = usage(rows)
  const { complete, firstPass } = outcomes
  const all = scores.filter(n => n === 3).length
  const none = scores.filter(n => n === 0).length
  const mixed = scores.length - all - none
  // Of three pairs within a task, all agree on a constant outcome and only one on a split.
  const agreement = (3 * (all + none) + mixed) / (3 * scores.length)
  return { n, ...outcomes, ...totals, ...cost,
    success: complete / n, firstPassRate: firstPass / n,
    recoveryRate: divide(outcomes.recovered, outcomes.recoveryAttempted),
    undelivered: rows.filter(r => r.device && !r.delivered).length,
    withExtraActions: rows.filter(r => r.extraActions > 0).length,
    rounds: rounds.map(i => rows.filter(r => r.round === i && r.complete).length),
    stability: { all, mixed, none, agreement },
    // Charge unsuccessful attempts too. Keep undefined rates distinct from zero cost.
    perSuccess: { elapsedMs: divide(cost.elapsedMs.sum, complete), calls: divide(totals.calls, complete),
      tokens: divide(cost.tokens.sum, complete), estimatedCNY: divide(cost.estimatedCNY, complete) } }
}

// Exact two-sided permutation tail under exchangeability of the arm labels within
// each task. Swap all three rounds together. Tied tasks leave the distribution unchanged.
function signFlipP(deltas) {
  const observed = Math.abs(sum(deltas))
  if (!observed) return 1
  let mass = new Map([[0, 1]])
  for (const delta of deltas) {
    if (!delta) continue
    const next = new Map()
    for (const [total, p] of mass) {
      for (const shifted of [total - delta, total + delta]) {
        next.set(shifted, (next.get(shifted) ?? 0) + p / 2)
      }
    }
    mass = next
  }
  return sum([...mass].filter(([total]) => Math.abs(total) >= observed).map(([, p]) => p))
}

function compareGroup(rows) {
  const blocks = new Map()
  for (const r of rows) {
    assert(arms.includes(r.arm) && rounds.includes(r.round), 'Invalid arm or repetition')
    assert(typeof r.task === 'string' && r.task.trim() && ['sandbox', 'foreground'].includes(r.path), 'Invalid task or path')
    for (const k of flags) assert.equal(typeof r[k], 'boolean', 'Expected a boolean for ' + k)
    for (const k of [...counts, 'input', 'output']) assert(Number.isSafeInteger(r[k]) && r[k] >= 0, 'Invalid ' + k)
    assert(Number.isFinite(r.elapsedMs) && r.elapsedMs >= 0, 'Invalid elapsedMs')
    assert(!r.complete || r.device && r.delivered && !r.falsePositive, 'Contradictory completion')
    assert(!r.firstPass || r.complete, 'First-pass success requires completion')
    assert(!r.recovered || r.recoveryAttempted, 'Recovery requires an attempt')
    assert(r.deliveredLookups <= r.searches, 'More delivered lookups than searches')
    if (!blocks.has(r.task)) blocks.set(r.task, { path: r.path, old: [], new: [] })
    const block = blocks.get(r.task)
    assert.equal(r.path, block.path, 'Unmatched path for ' + r.task)
    assert(!block[r.arm][r.round - 1], 'Duplicate trial for ' + r.task)
    block[r.arm][r.round - 1] = r
  }

  const tasks = []
  const shared = { old: [], new: [] }
  let wins = 0, losses = 0, both = 0, neither = 0
  for (const task of [...blocks.keys()].sort()) {
    const block = blocks.get(task)
    for (const i of rounds) {
      const a = block.old[i - 1], b = block.new[i - 1]
      assert(a && b, 'Missing trial for ' + task + ' in round ' + i)
      if (a.complete && b.complete) {
        shared.old.push(a)
        shared.new.push(b)
        both++
      } else if (b.complete) wins++
      else if (a.complete) losses++
      else neither++
    }
    tasks.push({ task, path: block.path, old: block.old.map(r => +r.complete), new: block.new.map(r => +r.complete) })
  }
  const deltas = tasks.map(t => sum(t.new) - sum(t.old))
  const report = arm => summarize(rows.filter(r => r.arm === arm), tasks.map(t => sum(t[arm])))
  return { old: report('old'), new: report('new'), tasks, paired: {
    wins, losses, both, neither, delta: sum(deltas) / (tasks.length * rounds.length),
    taskWins: deltas.filter(n => n > 0).length, taskLosses: deltas.filter(n => n < 0).length,
    taskTies: deltas.filter(n => n === 0).length, signFlipP: signFlipP(deltas),
    // Also compare like-for-like costs without letting quick failures appear faster.
    common: { old: usage(shared.old), new: usage(shared.new) },
  } }
}

export function compare(items) {
  assert(Array.isArray(items) && items.length, 'Expected reviewed trials')
  const groups = ['fresh', 'regression']
  assert(items.every(item => groups.includes(item.group)), 'Unknown task group')
  const result = {}
  for (const group of groups) {
    const rows = items.filter(item => item.group === group)
    if (rows.length) result[group] = compareGroup(rows)
  }
  return result
}
