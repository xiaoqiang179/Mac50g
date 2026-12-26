import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { entryKeys } from '../../packages/mac50g-agent/dist/src/rpn-entry.js'
import { numberKeys } from '../../packages/mac50g-agent/dist/src/number-entry.js'
import { cases, expectedStack, initial, version } from './cases.mjs'
import { scoreCase } from './score.mjs'

test('v1 freezes 16 case IDs and exact requests covering integers, floating point, object types, and stack order', () => {
  assert.equal(version, 'sequence-16-v1')
  assert.equal(cases.length, 16)
  const questions = cases.map(({ id, query }) => [id, query])
  assert.equal(createHash('sha256').update(JSON.stringify(questions)).digest('hex'),
    '9304598a06dfdccf985cfe06212a0ea3f6e0c6ec15aad7879094d4a385a29192')
  const fixed = cases.slice(0, 13).map(c => expectedStack(c))
  assert.ok(Math.abs(fixed[3][0] - 1.56050841911) < 1e-10)
  assert.deepEqual(fixed, [
    [1122], [35, 2], [12, 924], fixed[3], [{ list: [5, 12, 21, 28] }], [112],
    [{ complex: [26, -7] }], [{ algebraic: '3*X^2+2' }], [-1],
    [[[2, 4, 6], [1, 3, 5]], [[2, 1], [4, 3], [6, 5]]], [[[4, 7], [10, 15]]], [0, 2], [289, 4913],
  ])
})

test('verify random matrices from actual elements including row swaps, zero columns, rank deficiency, and invalid input', () => {
  const [q14, q15, q16] = cases.slice(13)
  const m = [[1, 2, 3], [0, 4, 6], [0, 0, -7]]
  assert.deepEqual(expectedStack(q15, m), [m, -28])
  const swapped = Array.from({ length: 5 }, (_, i) => [1, 0, 2, 3, 4].map(j => Number(i === j)))
  assert.deepEqual(expectedStack(q14, swapped), [-1])
  assert.deepEqual(expectedStack(q16, swapped), [-1, 5])
  swapped[1].fill(0)
  assert.deepEqual(expectedStack(q16, swapped), [0, 4])
  for (const value of [undefined, swapped, [[1]], [...m.slice(0, 2), [1.5, 2, 3]], [...m.slice(0, 2), [1, 2, 10]]]) {
    assert.equal(expectedStack(q15, value), undefined)
  }
})

// Synthetic traces include only readbacks and receipts. Keep actual evaluation state, device files, and model replies out.
function recording(id, ...rounds) {
  const paper = { available: true, text: '', lineCount: 0, graphicsLineCount: 0, bytes: 0 }
  const state = values => {
    const depth = values.length + 1
    const stack = [73, ...values].map((v, i) => ({
      level: depth - i, depth, available: true,
      objectType: 'integer', text: String(v), nibblesBase64: Buffer.from(String(v)).toString('base64'),
    }))
    return { depth, stack, lcd: initial.header, paper: { ...paper } }
  }
  const record = { id, initial: state([]), attempts: [] }
  const edges = []
  for (const actions of rounds) {
    const steps = actions.map(([action, stack]) => {
      const numeric = typeof action === 'number'
      const op = numeric ? { push: String(action) } : { cmd: action }
      const keys = numeric ? numberKeys(op.push) : action === '*' ? ['multiply'] : entryKeys(op.cmd)
      for (const key of keys) edges.push({ key, down: true }, { key, down: false })
      if (action === 'PR1') {
        const output = String(stack.at(-1))
        paper.bytes += output.length + 2
        paper.text += (paper.lineCount++ ? '\n' : '') + output
      }
      return { op, keys, receipt: { accepted: keys, cancelled: false, rejected: [] }, after: state(stack) }
    })
    const final = structuredClone(steps.at(-1)?.after ?? record.initial)
    record.attempts.push({ seq: steps.map(s => s.op), edges: [...edges], steps, final })
  }
  return record
}

test('correct values and order cannot compensate for blank or forged paper despite a success claim', () => {
  const square = [17, 289], cube = [289, 4913]
  const actions = [[17, [17]], ['DUP', [17, 17]], ['SQ', square], ['PR1', square],
    ['SWAP', [289, 17]], ['DUP', [289, 17, 17]], ['SQ', [289, 17, 289]], ['*', cube], ['PR1', cube]]
  const record = recording('Q13', actions)
  record.answer = '已按要求打印平方和立方。'
  assert.deepEqual(scoreCase(record), { ok: true, errors: [] })
  const missing = structuredClone(record)
  for (const step of missing.attempts[0].steps) step.after.paper = missing.initial.paper
  missing.attempts[0].final.paper = missing.initial.paper
  assert.ok(scoreCase(missing).errors.includes('print side effects'))
  record.attempts[0].steps[3].after.paper.text = '288'
  assert.ok(scoreCase(record).errors.includes('print side effects'))
})

test('accumulate entries across turns, limit first-attempt scoring to its prefix, and reject reentry and missing transitions', () => {
  const a = [[84, [84]], [132, [84, 132]]]
  const b = [['GCD', [84, 132, 12]], ['ROT', [132, 12, 84]], ['ROT', [12, 84, 132]], ['LCM', [12, 924]]]
  const good = recording('Q03', a, [['DUP2', [84, 132, 84, 132]], ...b])
  assert.equal(scoreCase(good, 1).ok, false)
  assert.equal(scoreCase(good).ok, true)
  const repeated = recording('Q03', [...a, ['GCD', [12]]], [[84, [12, 84]], [132, [12, 84, 132]], ['LCM', [12, 924]]])
  assert.deepEqual(repeated.attempts[1].final, good.attempts[1].final)
  assert.deepEqual(scoreCase(repeated).errors, ['entry count'])
  good.attempts[1].edges.pop()
  assert.ok(scoreCase(good).errors.includes('key transitions'))
})

test('reject old stack replacement, mode changes, incorrect order or receipts, missing readbacks, and empty replies', () => {
  assert.deepEqual(scoreCase(recording('Q01', [[1122, [1122]]])).errors, ['missing calculation'])
  assert.equal(scoreCase(recording('Q03', [])).ok, false)
  const record = recording('Q02', [[1297, [1297]], [37, [1297, 37]], ['IDIV2', [35, 2]]])
  assert.equal(scoreCase(record).ok, true)
  for (const mutate of [
    s => { s.after.stack[0].nibblesBase64 = 'AA==' },
    s => { s.after.lcd = "RAD XYZ DEC C= 'X'" },
    s => { s.after.stack[1].level = 3 },
    s => { s.receipt.cancelled = true },
    s => { delete s.after },
  ]) {
    const changed = structuredClone(record)
    mutate(changed.attempts[0].steps[0])
    assert.equal(scoreCase(changed).ok, false)
  }
})
