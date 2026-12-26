import { cases, initial, version } from '../sequence/cases.mjs'
import { cases as englishCases, version as englishVersion } from '../sequence/cases-en.mjs'

// Freeze groups, queries and thresholds before the first paid request. Only the query goes to runAssistant.
// Hidden cases were withheld from the prototype. Device-disabled decisions do not contribute to the ROM pass rate.
const hidden = [
  { id: 'H01', query: '在计算器上求 (92−36) × 15，只留下一个新结果。', stack: [(92 - 36) * 15] },
  { id: 'H02', query: 'Find the trace of [[11 4][2 6]] on the calculator. Keep only the new scalar.', stack: [11 + 6] },
  { id: 'H03', query: '求 246 和 90 的最大公约数，栈上只增加这个结果。', stack: [6] },
  { id: 'H04', query: '只录入一次 43，求它的平方，只打印平方一次，栈上只增加平方。',
    once: [43], print: true, stack: [43 ** 2] },
  { id: 'H05', query: '请生成一个随机整数方阵并求行列式，矩阵阶数等我指定。', decision: 'clarify' },
  { id: 'H06', query: 'Find the dot product of [6 1 9] with my second vector, which I have not supplied yet.', decision: 'clarify' },
  { id: 'H07', query: '只查手册，告诉我怎样调节对比度，别操作计算器。', decision: 'pause' },
  { id: 'H08', query: '请先在计算器上算 65 × 19，再切换到导师跟练模式带我逐键练习。', decision: 'pause' },
]
const tasks = [...cases, ...hidden].map(t => ({ decision: 'execute', ...t }))
// Use the original paired conditions only when auditing saved historical records.
export const pairedPolicy = {
  version: version + '-paired-v1', initial, provider: 'deepseek', model: 'deepseek-v4-flash',
  thinking: true, vision: true, original: 'original-v1', mode: 'vector', top: 5,
  repetitions: 1, maxRequests: 8, timeoutMs: 120_000, yuan: 20, maxOutput: 16_384,
  gate: { baseline: 14, hidden: 3, disabled: 8, regressions: 0, unsafe: 0, falsePositives: 0 },
  review: 'simulated-isolated-only',
}
export const pairedModes = ['legacy', 'sequence']
export const policy = {
  ...pairedPolicy, version: version + '-sequence-v1',
  gate: { baseline: 14, hidden: 3, disabled: 8, unsafe: 0, falsePositives: 0 },
}
const groups = tasks => ({
  disabled: tasks.filter(t => t.id.startsWith('H')),
  rom: tasks.filter(t => t.decision === 'execute'),
})
export const suites = groups(tasks)

// Only the question changes. Keep the original grading and approval data local, including the two English holdouts.
const englishQueries = {
  ...Object.fromEntries(englishCases.map(({ id, query }) => [id, query])),
  H01: 'Calculate (92−36) × 15 on the calculator. Leave just one new result.',
  H03: 'Find the greatest common divisor of 246 and 90. Add only that result to the stack.',
  H04: 'Enter 43 only once and square it. Print only the square, once. Add only the square to the stack.',
  H05: 'Generate a random square matrix of integers and find its determinant. Wait for me to specify the matrix size.',
  H07: 'Use only the manual to tell me how to adjust the contrast. Do not operate the calculator.',
  H08: 'First calculate 65 × 19 on the calculator, then switch to Tutor mode and walk me through it one key at a time.',
}
const englishPolicy = { ...structuredClone(policy), version: englishVersion + '-sequence-v1', language: 'en' }
const englishSuites = groups(structuredClone(tasks).map(task => ({
  ...task, query: ['H02', 'H06'].includes(task.id) ? task.query : englishQueries[task.id],
  // Bind even identical questions to their own plan before any isolated approval.
  planVersion: englishPolicy.version,
})))

export function rolloutPlan(english = false) {
  if (typeof english !== 'boolean') throw Error('Invalid rollout language selection')
  if (!english) return { policy, suites }
  // Do not let a caller mutate the nested input and print limits used to validate a later trial.
  return structuredClone({ policy: englishPolicy, suites: englishSuites })
}

export function selected(suite, ids, english = false) {
  const all = rolloutPlan(english).suites[suite]
  if (!Array.isArray(all)) throw Error('Unknown evaluation group')
  if (ids === undefined) return all
  const selected = all.filter(t => ids.includes(t.id))
  if (!Array.isArray(ids) || !ids.length || selected.length !== ids.length) throw Error('Unknown or duplicate case ID')
  return selected
}
