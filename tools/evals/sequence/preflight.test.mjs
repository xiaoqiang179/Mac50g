import assert from 'node:assert/strict'
import test from 'node:test'
import { entryKeys } from '../../packages/mac50g-agent/dist/src/rpn-entry.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { cases } from './cases.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'

test('all 16 valid proposals pass preflight with equivalent raw keys and preserve the old stack at the bottom', () => {
  assert.equal(cases.length, 16)
  for (const [i, task] of cases.entries()) {
    const { steps, permit } = fixture(i)
    const prepared = preflightSequence({ steps }, permit, scene)
    assert.ok(prepared.steps, task.id + ' ' + JSON.stringify(prepared.result?.error))
    assert.deepEqual(prepared.steps.map(s => s.op), steps)
    assert.equal(prepared.steps.at(-1).expected.length, task.stack.length + 1, task.id)
    for (const s of prepared.steps) assert.deepEqual(s.expected.at(-1), { level: 1 }, task.id)
    assert.deepEqual(prepared.steps.flatMap(s => s.print ?? []), permit.prints, task.id)
    const raw = preflightSequence({ steps: prepared.steps.map(({ keys }) => ({ keys })) }, permit, scene)
    assert.deepEqual(raw.steps?.map(s => s.actions), prepared.steps.map(s => s.actions), task.id)
    if (task.id === 'Q07') assert.ok(!prepared.steps.flatMap(s => s.keys).includes('mode'))
  }
})

function denied(steps, permit, step, code) {
  const { result } = preflightSequence({ steps }, permit, scene)
  assert.equal(result?.status, 'rejected')
  assert.deepEqual([result.executed, result.steps, result.error.step, result.error.code, result.error.inputSent],
    [0, [], step, code, false])
}

test('reject the Q12 type order, Q13 repeated backspaces, and Q15 misspelled print command before the first key', () => {
  const q12 = fixture(11), q13 = fixture(12), q15 = fixture(14)
  denied(q12.steps.filter(s => s.cmd !== 'SWAP'), q12.permit, 4, 'invalid_stack')
  denied(Array.from({ length: 24 }, () => ({ keys: ['backspace'] })), q13.permit, 1, 'unauthorized')
  denied([...q13.steps.slice(0, 2), ...Array.from({ length: 5 }, () => ({ keys: ['backspace'] }))],
    q13.permit, 5, 'unauthorized')
  denied(q15.steps.map(s => s.cmd === 'PR1' ? { cmd: 'PRINT' } : s), q15.permit, 6, 'unsupported_command')
})

test('verify print targets by input identity and producer so copies, swaps, split steps, and reentry cannot add prints', () => {
  for (const n of [12, 14, 15]) {
    const { steps, permit } = fixture(n)
    const first = steps.findIndex(s => s.cmd === 'PR1')
    const wrong = { ...permit, prints: [...permit.prints].reverse() }
    denied(steps, wrong, first + 1, 'unauthorized')
    const keys = entryKeys('PR1')
    denied([...steps, { keys: keys.slice(0, -1) }, { keys: ['enter'] }], permit, steps.length + 2, 'unauthorized')
    denied([steps[0], steps[0]], permit, 2, 'unauthorized')
  }
  const { steps, permit } = fixture(14)
  denied(steps.filter(s => s.cmd !== 'SWAP'), permit, 5, 'unauthorized')
  denied(steps, { ...permit, prints: [] }, 6, 'unauthorized')
  const dual = fixture(15)
  denied(dual.steps.map(s => s.cmd === 'RANK' ? { cmd: 'DET' } : s), dual.permit, 8, 'unauthorized')
})

test('check random generation and printing in approved order and distinguish equal-sized samples', () => {
  const steps = [{ push: '{2 2}' }, { cmd: 'RANM' }, { cmd: 'PR1' },
    { push: '{2 2}' }, { cmd: 'RANM' }, { cmd: 'PR1' }]
  const permit = {
    intent: '独立试验', inputs: [{ value: '{2 2}' }, { value: '{2 2}' }], generations: ['RANM', 'RANM'],
    prints: [1, 2].map(i => ({ kind: 'object', target: { cmd: 'RANM', args: [{ input: i }], generation: i } })),
    maxDepth: 10, maxKeys: 256, maxElements: 100,
  }
  const prepared = preflightSequence({ steps }, permit, scene)
  assert.deepEqual(prepared.steps?.filter(s => s.generation).map(s => s.generation), [1, 2])
  denied(steps, { ...permit, generations: ['RANM'] }, 5, 'unauthorized')
  denied(steps, { ...permit, generations: ['RANM', 'RAND'] }, 5, 'unauthorized')
  const wrong = structuredClone(permit)
  wrong.prints[1].target.generation = 1
  denied(steps, wrong, 6, 'unauthorized')
  denied(steps, { ...permit, prints: permit.prints.slice(0, 1) }, 6, 'unauthorized')
})
