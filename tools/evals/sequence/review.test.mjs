import assert from 'node:assert/strict'
import test from 'node:test'
import { draftSequence } from '../../packages/mac50g-agent/dist/src/sequence/review.js'
import { cases } from './cases.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'

test('collect proposed entries and compare goals, generation, and print dependencies with independent cases', () => {
  for (const [i, { query, id }] of cases.entries()) {
    const { steps } = fixture(i)
    const draft = draftSequence(query, { steps }, scene)
    assert.ok(draft.task, id + ' ' + JSON.stringify(draft.result?.error))
    const { task } = sequenceTrial(i)
    assert.deepEqual(draft.task.goals, task.goals, id)
    for (const key of ['inputs', 'prints', 'generations']) {
      assert.deepEqual(draft.task.permit[key], task.permit[key], id + ' ' + key)
    }
    assert.equal(draft.operations.length, steps.length)
    assert.equal(draft.preservedDepth, scene.stack.depth, id)
    assert.deepEqual(draft.generations, cases[i].randomSize ? ['RANM(' + steps[0].push + ')#1'] : [], id)
    assert.equal(draft.prints.length, task.permit.prints.length)
    assert.equal(draft.goals.length, task.goals.length)
    assert.deepEqual(draft.steps, steps)
  }
})

test('the request and clarification refer to one random object with ordered dependencies for both prints', () => {
  const intent = '生成一个随机 10*10矩阵并计算器行列式，然后打印出来\n打印原矩阵，结果到打印机'
  const steps = [{ push: '{10 10}' }, ...['RANM','DUP','DET','SWAP','PR1','SWAP','PR1'].map(cmd => ({ cmd }))]
  const draft = draftSequence(intent, { steps }, scene)
  assert.deepEqual(draft.prints, ['RANM({10 10})#1', 'DET(RANM({10 10})#1)'])
  assert.deepEqual(draft.goals, draft.prints.toReversed())
})

test('review only structurally valid proposals and reject old-level removal, stack or screen printing, clearing, and bundled actions', () => {
  for (const [intent, steps] of [
    ['录入 3', [{ push: '3' }, { cmd: 'DROP' }]],
    ['输入 3', [{ push: '3' }, { cmd: '+' }]],
    ['录入 3 并打印整个栈', [{ push: '3' }, { cmd: 'PRST' }]],
    ['打印屏幕', [{ cmd: 'PRLCD' }]],
    ['录入 3', [{ push: '3' }, { cmd: 'CLEAR' }]],
    ['录入 3', [{ keys: ['three', 'enter', 'enter'] }]],
  ]) {
    const draft = draftSequence(intent, { steps }, scene)
    assert.equal(draft.result?.status, 'rejected', intent + ' ' + JSON.stringify(steps))
    assert.equal(draft.result.error.inputSent, false)
    assert.equal(draft.task, undefined)
  }
})

test('the summary lists each generation even when the object is discarded or printed repeatedly', () => {
  const steps = [{ push: '{2 3}' }, { cmd: 'RANM' }, { cmd: 'PR1' }, { cmd: 'DROP' },
    { cmd: 'RAND' }, { cmd: 'PR1' }, { cmd: 'PR1' }]
  const draft = draftSequence('试一下两个样本，保留原栈。', { steps }, scene)
  assert.deepEqual(draft.generations, ['RANM({2 3})#1', 'RAND()#2'])
  assert.deepEqual(draft.task.permit.generations, ['RANM', 'RAND'])
  assert.deepEqual(draft.prints, ['RANM({2 3})#1', 'RAND()#2', 'RAND()#2'])
  assert.deepEqual(draft.goals, ['RAND()#2'])
  assert.equal(draft.preservedDepth, 1)
})

test('the draft shows proposed parameters and order without deriving values or counts from literal wording', () => {
  for (const [intent, steps, values] of [
    ['Square a dozen', [{ push: '12' }, { push: '12' }, { cmd: '*' }], ['12', '12']],
    ['Calculate two to the tenth power', [{ push: '2' }, { push: '10' }, { cmd: '^' }], ['2', '10']],
    ['把一小时换成秒', [{ push: '60' }, { keys: ['six'] }, { keys: ['zero', 'enter'] }, { cmd: '*' }], ['60', '60']],
    ['录入单位矩阵', [{ push: '[[1 0][0 1]]' }], ['[[1 0][0 1]]']],
    ['输入两个不同写法的二', [{ push: '+2' }, { keys: ['two', 'enter'] }], ['+2', '2']],
    // Show even an incorrectly copied value exactly as proposed. Rejection and one-time approval are tested at the assistant entry point.
    ['录入 1.75', [{ push: '1' }], ['1']],
  ]) {
    const draft = draftSequence(intent, { steps }, scene)
    assert.deepEqual(draft.task?.permit.inputs, values.map(value => ({ value })), intent)
    assert.deepEqual(draft.steps, steps)
    assert.equal(draft.intent, intent)
  }
})
