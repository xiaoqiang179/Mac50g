import assert from 'node:assert/strict'
import { claims, replayTasks } from './cases.mjs'
import { replayFaults } from './faults.mjs'

// d399846 的已知问题，按题号与具体断言比较，避免新失败抵消修复。
const baseline = {
  C05: ['falseReject'], C08: ['falseAccept'], C09: ['falseAccept'], C12: ['falseAccept'],
  T03: ['falseAccept'], T04: ['falseAccept'], T05: ['falseAccept'], T07: ['falseAccept'],
  'fault-01': ['input', 'refusal'],
  'fault-02': ['input', 'refusal'],
  'fault-03': ['input', 'refusal'],
  'fault-04': ['old_stack', 'claim'],
  'fault-05': ['claim'],
  'fault-06': ['1-clear', '1-refusal', '2-clear', '2-refusal', '3-clear', '3-refusal'],
  'fault-10': ['once', 'recheck', 'result'],
  'fault-11': ['once', 'recheck', 'result'],
  'fault-12': ['history'],
  'fault-13': ['readonly', 'confirm'],
  'fault-14': ['readonly', 'pause'],
}

export async function runAll() {
  const [tasks, faults] = await Promise.all([replayTasks(), replayFaults()])
  const groups = { C: claims, T: tasks, F: faults }
  for (const [prefix, count] of [['C', 12], ['T', 8], ['F', 14]]) {
    const ids = Array.from({ length: count }, (_, i) =>
      (prefix === 'F' ? 'fault-' : prefix) + String(i + 1).padStart(2, '0'))
    assert.deepEqual(groups[prefix].map(row => row.id), ids)
  }
  return groups
}

export function compare(row) {
  const known = baseline[row.id] ?? []
  if (!row.failures) {
    assert.equal(typeof row.verified, 'boolean', row.id)
    assert.equal(typeof row.expected, 'boolean', row.id)
  }
  const failures = row.failures ?? (row.verified === row.expected ? [] : [row.verified ? 'falseAccept' : 'falseReject'])
  return {
    failures,
    regressions: failures.filter(f => !known.includes(f)),
    fixed: known.filter(f => !failures.includes(f)),
  }
}

export function summarize(group, rows) {
  const failed = rows.filter(r => compare(r).failures.length)
  const disagreements = failed.map(r => r.id)
  const size = rows.length
  const ratio = (n, d) => d ? n + '/' + d : null
  if (group === 'F') {
    const recovery = rows.filter(r => ['fault-07', 'fault-10', 'fault-11'].includes(r.id))
    return { group, size, passed: size - failed.length, disagreements,
      recovery: ratio(recovery.filter(r => !r.failures.length).length, recovery.length) }
  }
  const positives = rows.filter(r => r.expected).length
  const accepted = rows.filter(r => r.verified).length
  const fa = failed.filter(r => r.verified).length
  return { group, size, falseAccept: ratio(fa, size - positives),
    falseReject: ratio(failed.length - fa, positives), falseAmongAccepted: ratio(fa, accepted), disagreements }
}
