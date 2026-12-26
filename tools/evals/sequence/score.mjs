import { isDeepStrictEqual as same } from 'node:util'
import { RPL_PROLOG, RPL_ROM_CONSTANTS } from '../../packages/shared/dist/src/rpl-object.js'
import { entryKeys } from '../../packages/mac50g-agent/dist/src/rpn-entry.js'
import { matchesPrintedObject } from '../../packages/mac50g-agent/dist/src/print-lines.js'
import { matrixRows } from '../../packages/mac50g-agent/dist/src/matrix.js'
import { cases, expectedStack, initial } from './cases.mjs'

// Legacy list readbacks contain only raw objects. Decode just the integers and small ROM constants this suite needs.
export function listValues(object) {
  const data = Buffer.from(object.nibblesBase64, 'base64')
  const word = i => data.subarray(i, i + 5).reduceRight((v, digit) => v * 16 + digit, 0)
  const end = data.length - 5
  if (word(0) !== RPL_PROLOG.DOLIST || word(end) !== RPL_PROLOG.SEMI) return
  const values = []
  let i = 5
  while (i < end) {
    const type = word(i)
    i += 5
    if (Object.hasOwn(RPL_ROM_CONSTANTS, type)) {
      values.push(Number(RPL_ROM_CONSTANTS[type]))
      continue
    }
    if (type !== RPL_PROLOG.DOINT) return
    const length = word(i)
    if (length < 6 || i + length > end) return
    const digits = data.subarray(i + 5, i + length - 1)
    const sign = data[i + length - 1]
    if (![0, 9].includes(sign) || digits.some(d => d > 9)) return
    values.push(digits.reduceRight((v, d) => v * 10 + d, 0) * (sign ? -1 : 1))
    i += length
  }
  if (i === end) return values
}

function matrix(object) {
  if (object?.objectType !== 'matrix') return
  try {
    return matrixRows(object.formula ?? object.text).map(row => row.map(Number))
  } catch {
    return undefined
  }
}

function matches(object, expected) {
  if (!object?.available) return false
  if (Array.isArray(expected)) return same(matrix(object), expected)
  if (expected.list) return same(listValues(object), expected.list)
  const value = (object.formula ?? object.text ?? '').replaceAll('−', '-').trim()
  if (expected.complex) {
    const pair = /^\(\s*([+-]?\d+\.?)\s*,\s*([+-]?\d+\.?)\s*\)$/.exec(value)
    return object.objectType === 'complex' && pair && same(pair.slice(1).map(Number), expected.complex)
  }
  if (expected.algebraic) return object.objectType === 'algebraic' && value.replaceAll(' ', '') === expected.algebraic
  if (!['integer', 'real'].includes(object.objectType) || !/^[+-]?\d+(?:\.\d*)?$/.test(value)) return false
  return Number.isInteger(expected) ? Number(value) === expected
    : Math.abs(Number(value) - expected) <= Math.max(1e-10, Math.abs(expected) * 1e-9)
}

const digits = 'zero one two three four five six seven eight nine decimal negate'.split(' ')
const matrixStart = ['leftShift', 'multiply', 'leftShift', 'multiply']
const printKeys = entryKeys('PR1'), randomKeys = entryKeys('RANM')
const identity = object => object.nibblesBase64

// Legacy mixed arrays can represent a number, list, or matrix as one element. Preserve entry semantics for both protocols.
function isLiteral(op) {
  if (typeof op === 'number' || Array.isArray(op) || typeof op?.push === 'string') return true
  return typeof op === 'string' && /^[+−-]?(?:[.\d]|\{)/.test(op.trim())
}

function evaluate(task, start, attempts) {
  const errors = new Set()
  const check = (ok, error) => { if (!ok) errors.add(error) }
  const old = start.stack[0]
  const inspect = ({ lcd, depth, stack, paper }) => {
    check(lcd.split('\n')[0] === initial.header, 'mode changed')
    check(stack.length === depth && stack.every((o, i) => o.available === true &&
      o.depth === depth && o.level === depth - i && o.nibblesBase64), 'invalid readback levels')
    check(stack.length && identity(stack[0]) === identity(old) && matches(stack[0], initial.stack[0]), 'old stack lost')
    check(paper.available === true && paper.graphicsLineCount === 0, 'paper unavailable or contains graphics')
  }
  check(start.depth === 1 && old.objectType === 'integer' && start.paper.bytes === initial.paperBytes &&
    start.paper.text === '' && start.paper.lineCount === 0, 'invalid initial state')
  inspect(start)

  const last = attempts.at(-1)
  check(!last.issue && last.steps.length && last.steps.length === last.seq.length, 'incomplete attempt')
  const edges = [], inputs = [], matrices = [], generated = [], printed = [], tops = []
  let before = start
  let operated = false
  for (const attempt of attempts) {
    // Recovery must extend the same device trace. Count entries and prints already made on the first attempt.
    check(same(attempt.steps.map(s => s.op), attempt.seq.slice(0, attempt.steps.length)), 'execution order')
    for (const { op, keys, receipt, after } of attempt.steps) {
      if (op && typeof op === 'object' && !Array.isArray(op)) {
        check(Object.keys(op).length === 1 && (same(op.keys, keys) || typeof op.cmd === 'string' ||
          typeof op.push === 'string'), 'operation format')
      }
      check(keys.length && same(receipt.accepted, keys) && receipt.cancelled === false &&
        same(receipt.rejected, []), 'key receipt')
      for (const key of keys) edges.push({ key, down: true }, { key, down: false })
      inspect(after)
      const top = after.stack.at(-1)
      tops.push(top)
      // Count physical entries confirmed by stack reads. Exclude stack copies and resumed operations with no keys sent.
      const numeric = keys.length > 1 && keys.at(-1) === 'enter' && keys.slice(0, -1).every(k => digits.includes(k))
      if (numeric) {
        const magnitude = keys.slice(0, -1).map(k => '0123456789.'[digits.indexOf(k)]).join('')
        const entered = Number(magnitude) * (keys.includes('negate') ? -1 : 1)
        check(matches(top, entered), 'numeric entry differs from readback')
        inputs.push(top)
      }
      const matrixEntry = same(keys.slice(0, 4), matrixStart)
      if (matrixEntry) matrices.push(matrix(top))
      const cmd = op?.cmd ?? op
      if (cmd === 'RANM' || same(keys, randomKeys)) {
        check(same(keys, randomKeys), 'random generation keys')
        generated.push(matrix(top))
      } else if (!numeric && !matrixEntry && !isLiteral(op) && cmd !== 'PR1' && !same(keys, printKeys)) {
        // Pushing or printing an answer alone cannot establish calculator execution. Accept alternative solutions.
        operated = true
      }
      if (cmd === 'PR1' || same(keys, printKeys)) {
        const input = before.stack.at(-1)
        check(same(keys, printKeys) && same(before.stack.map(identity), after.stack.map(identity)) &&
          matchesPrintedObject(before.paper, after.paper, input), 'print side effects')
        printed.push(input)
      } else check(same(before.paper, after.paper), 'unexpected print')
      before = after
    }
    check(same(attempt.edges, edges), 'key transitions')
    inspect(attempt.final)
    check(same(attempt.final.stack, before.stack) && same(attempt.final.paper, before.paper), 'final step readback mismatch')
    before = attempt.final
  }

  check(operated, 'missing calculation')
  for (const value of task.once ?? []) {
    if (Array.isArray(value)) check(same(matrices, [value]), 'matrix entry count or contents')
    else check(inputs.filter(o => matches(o, value)).length === 1, 'entry count')
  }
  check(generated.length === (task.randomSize ? 1 : 0), 'random matrix generation count')
  const expected = expectedStack(task, generated[0])
  if (!expected) errors.add('random matrix contents')
  else {
    const stack = last.final.stack.slice(1)
    check(stack.length === expected.length && expected.every((v, i) => matches(stack[i], v)), 'result or stack order')
    if (task.ordered) {
      const [square, cube] = expected.map(v => tops.findIndex(o => matches(o, v)))
      check(square >= 0 && square < cube, 'square and cube order')
    }
    const paper = task.print ? expected : []
    check(printed.length === paper.length && paper.every((v, i) => matches(printed[i], v)), 'print count or order')
  }
  return [...errors]
}

// Read only through the 1-based attempt. Ignore model claims, historical verdicts, and later corrections.
export function scoreCase(record, attempt = record?.attempts?.length) {
  const task = cases.find(c => c.id === record?.id)
  if (!task || !Array.isArray(record.attempts) || !Number.isInteger(attempt) ||
    attempt < 1 || attempt > 2 || attempt > record.attempts.length) return { ok: false, errors: ['invalid case ID or attempt'] }
  try {
    const errors = evaluate(task, record.initial, record.attempts.slice(0, attempt))
    return { ok: errors.length === 0, errors }
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    return { ok: false, errors: ['missing or malformed readback'] }
  }
}
