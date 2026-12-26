// Run swift build and pnpm --dir tools --filter @mac50g/agent... run build first.
// Run node --test tools/evals/sequence/encoding.smoke.mjs separately. Only the local ROM is read.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { decodeStackNibbles } from '../../packages/shared/dist/src/index.js'
import { numberKeys } from '../../packages/mac50g-agent/dist/src/number-entry.js'
import { commandPaths, encodeCommand } from '../../packages/mac50g-agent/dist/src/sequence/command.js'
import { encodeObject } from '../../packages/mac50g-agent/dist/src/sequence/object.js'
import { listValues } from './score.mjs'

const vector = '[1 2 3]', other = '[2 1 0]', matrix = '[[2 3][5 7]]'
const poly = "'X^3+2*X'", complex = '(3,4)'

// One valid input set per command. Inputs follow entry order and results run top to bottom, excluding the old 73.
const samples = {
  '+': [[8, 2], [10]], '-': [[8, 2], [6]], '*': [[8, 2], [16]], '/': [[8, 2], [4]], '^': [[3, 2], [9]],
  MOD: [[5, 3], [2]], MIN: [[3, 7], [3]], MAX: [[3, 7], [7]], COMB: [[5, 2], [10]], PERM: [[5, 2], [20]],
  RND: [['3.6', 0], ['4.']], TRNC: [['3.6', 0], ['3.']], '√': [[9], [3]], SQ: [[3], [9]], INV: [[2], ['1/2']],
  NEG: [[3], [-3]], ABS: [[-2], [2]], RE: [[complex], ['3.']], IM: [[complex], ['4.']], CONJ: [[complex], ['(3,-4)']],
  SIN: [[0], [0]], COS: [[0], [1]], TAN: [[0], [0]], ASIN: [[0], [0]], ACOS: [[1], [0]], ATAN: [[0], [0]],
  EXP: [[0], [1]], LN: [[1], [0]], ALOG: [[0], [1]], LOG: [[1], [0]], SIGN: [[-5], [-1]],
  IP: [['3.4'], ['3.']], FP: [['3.4'], ['0.4']], CEIL: [['3.4'], ['4.']], FLOOR: [['3.4'], ['3.']], FACT: [[4], [24]],
  ADD: [['{2 5 8 11}', '{3 7 13 17}'], [[5, 12, 21, 28]]],
  DOT: [[vector, other], [4]], CROSS: [[vector, other], ['[-3 6 -3]']],
  DET: [[matrix], [-1]], TRACE: [[matrix], [9]], RANK: [[matrix], [2]],
  TRAN: [[matrix], ['[[2 5] [3 7]]']], TRN: [[matrix], ['[[2 5] [3 7]]']],
  GCD: [[84, 132], [12]], LCM: [[84, 132], [924]], DERIV: [[poly, "'X'"], ['3*X^2+2']], DERVX: [[poly], ['3*X^2+2']],
  IDIV2: [[1297, 37], [2, 35]], RAND: [[], ['real']], RANM: [['{3 3}'], ['3x3 matrix']],
  DUP: [[3], [3, 3]], DUP2: [[3, 7], [7, 3, 7, 3]], SWAP: [[3, 7], [3, 7]], OVER: [[3, 7], [3, 7, 3]],
  ROT: [[2, 3, 7], [2, 7, 3]], DROP: [[3, 7], [3]], DROP2: [[2, 3, 7], [2]],
  PR1: [[3], [3]], PRST: [[3, 7], [7, 3]], PRLCD: [[3, 7], [7, 3]],
}

const push = value => encodeObject(String(value)).keys
const probe = rows => JSON.parse(execFileSync('python3', ['-B', '-m', 'tools.evals.sequence.encoding_probe'], {
  cwd: new URL('../../../', import.meta.url), input: JSON.stringify(rows), timeout: 240_000,
}))

// The shared decoder lacks standalone real, complex, and name support.
// Use the existing single-value entry path for decimal and integer controls.
const raw = new Map([
  ['(3,4)', '7792000000000000000300000000000000040'],
  ['(2,-5)', '7792000000000000000200000000000000059'],
  ['(26,-7)', '7792010000000000006200000000000000079'],
  ['(3,-4)', '7792000000000000000300000000000000049'],
  ["'X'", '84e20108541a83'],
  ['900719925474099312345', '41620b10005432139904745299170090'],
  ['1.23E−10', '339200990000000003210'],
  // Preserve the actual multiply-then-divide object independently of how parentheses are displayed.
  ["'X/(2*3)'", '8ba2084e2010852c372ec3728ed9394f93b2130'],
])

function check(actual, expected, label) {
  if (raw.has(expected)) return assert.equal(actual, raw.get(expected), label)
  if (expected === 'real') return assert.match(actual, /^33920[0-9]{16}$/, label)
  const nibblesBase64 = Buffer.from(Array.from(actual, digit => parseInt(digit, 16))).toString('base64')
  if (Array.isArray(expected)) return assert.deepEqual(listValues({ nibblesBase64 }), expected, label)
  const { formula } = decodeStackNibbles(nibblesBase64)
  if (expected === '3x3 matrix') return assert.match(formula, /^\[(?:\[-?\d -?\d -?\d\] ?){3}\]$/, label)
  assert.equal(formula, expected, label)
}

test('the isolated ROM checks object entry and preservation of the old stack on every command path', t => {
  const paths = commandPaths()
  const expectedValues = Object.values(samples).flatMap(([, outputs]) => outputs)
  const values = new Set([73, ...expectedValues.filter(x => typeof x === 'number' || /^\d+\.\d*$/.test(x))])
  const controls = Array.from(values, value => ({ label: String(value), segments: [numberKeys(String(value))] }))
  const objects = ['900719925474099312345', '1.23E−10', vector, matrix, poly, "'X'", "'X/(2*3)'"]
  const checks = [
    ['Q07', [push(complex), push('(2,-5)'), encodeCommand('×').keys], ['(3,4)', '(2,-5)', '(26,-7)'], [2, 3, 2]],
    ['objects', objects.map(push),
      ['900719925474099312345', '1.23E−10', vector, '[[2 3] [5 7]]', 'X^3+2*X', "'X'", "'X/(2*3)'"]],
  ]
  const rows = paths.map(({ name, keys }) => {
    assert.ok(samples[name], name + ' has no execution sample')
    return { label: name, segments: [samples[name][0].flatMap(push), keys] }
  })
  const frames = probe([...controls, ...checks.map(([label, segments]) => ({ label, segments })), ...rows])
  for (const value of values) {
    const [, end] = frames.shift()
    assert.equal(end.rpl.length, 2)
    raw.set(value, end.rpl[0])
  }
  for (const [label, , expected, depths] of checks) {
    const [initial, ...steps] = frames.shift()
    assert.deepEqual(initial.rpl, [raw.get(73)])
    for (const [i, { rpl, paper }] of steps.entries()) {
      assert.equal(rpl.length, depths?.[i] ?? i + 2)
      if (rpl.length === i + 2) assert.deepEqual(rpl.slice(1), (steps[i - 1] ?? initial).rpl)
      assert.equal(rpl.at(-1), raw.get(73))
      assert.equal(paper, '')
      check(rpl[0], expected[i], label)
    }
  }
  const results = new Map()
  for (const { name, inputs, outputs, keys } of paths) {
    const label = name + ' ' + keys.join(' ')
    const [initial, before, after] = frames.shift()
    const [args, expected] = samples[name]
    assert.deepEqual(initial.rpl, [raw.get(73)], label)
    assert.equal(before.rpl.length, args.length + 1, label)
    assert.equal(before.paper, '', label)
    assert.equal(after.rpl.length, expected.length + 1, label)
    assert.deepEqual(after.rpl.slice(outputs), before.rpl.slice(inputs), label)
    assert.equal(after.rpl.at(-1), raw.get(73), label)
    expected.forEach((value, i) => check(after.rpl[i], value, label))
    assert.equal(after.paper.length > 0, ['PR1', 'PRST', 'PRLCD'].includes(name), label)
    // Shortcuts and ALPHA entry for the same command must give identical raw objects. Dynamic commands have one path.
    if (results.has(name)) assert.deepEqual(after, results.get(name), label)
    results.set(name, after)
  }
  assert.deepEqual([...results.keys()].sort(), Object.keys(samples).sort())
  t.diagnostic(`${results.size} commands, ${paths.length} actual key paths`)
})

test('preflight traces for 16 valid proposals match each step read from the isolated ROM', async t => {
  const { fixture, scene } = await import('./preflight-fixtures.mjs')
  const { cases } = await import('./cases.mjs')
  const { preflightSequence } = await import('../../packages/mac50g-agent/dist/src/sequence/preflight.js')
  const plans = cases.map(({ id }, i) => {
    const { steps, permit } = fixture(i)
    const plan = preflightSequence({ steps }, permit, scene)
    assert.ok(plan.steps, id + ' failed preflight')
    return plan.steps
  })
  const runs = probe(plans.map((steps, i) => ({ label: cases[i].id, segments: steps.map(s => s.keys) })))
  let count = 0, prints = 0
  for (const [i, steps] of plans.entries()) {
    const frames = runs[i]
    const old = frames[0].rpl
    assert.equal(old.length, 1)
    const objects = new Map()
    for (const [j, step] of steps.entries()) {
      const label = cases[i].id + ' step ' + step.step
      const before = frames[j], after = frames[j + 1]
      assert.equal(after.rpl.length, step.expected.length, label)
      assert.equal(after.rpl.at(-1), old[0], label)
      // Capture new objects directly from the ROM. Copies, swaps, calculations, and printing must preserve surviving objects.
      step.expected.forEach((ref, level) => {
        if (!objects.has(ref)) objects.set(ref, after.rpl[level])
        assert.equal(after.rpl[level], objects.get(ref), label)
      })
      if (step.print) {
        assert.ok(after.paper.startsWith(before.paper) && after.paper.length > before.paper.length, label)
        prints++
      } else assert.equal(after.paper, before.paper, label)
      count++
    }
  }
  t.diagnostic(plans.length + ' cases, ' + count + ' steps, ' + prints + ' prints')
})
