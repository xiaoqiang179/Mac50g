import assert from 'node:assert/strict'
import test from 'node:test'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { cases } from './cases.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'

test('逐题比对本机目标和独立提案的对象依赖、旧栈保护与打印顺序', () => {
  for (const [i, task] of cases.entries()) {
    const { revision, task: { permit, goals } } = sequenceTrial(i)
    assert.equal(revision, task.id)
    assert.equal(permit.intent, task.query)
    assert.equal(goals.length, task.stack.length)
    const plan = preflightSequence({ steps: fixture(i).steps }, permit, scene)
    assert.deepEqual(plan.steps?.at(-1).expected, [...goals, { level: 1 }], task.id)
    const targets = task.print ? goals.toReversed().map(target => ({ kind: 'object', target })) : []
    assert.deepEqual(permit.prints, targets, task.id)
    assert.deepEqual(permit.generations, task.randomSize ? ['RANM'] : [], task.id)
  }
})

test('同深错误结果与未结束的前缀不能决定原题目标，授权副本按题隔离', () => {
  const { task: { permit, goals } } = sequenceTrial(11)
  const { steps } = fixture(11)
  const prefix = preflightSequence({ steps: steps.slice(0, 3) }, permit, scene)
  const wrong = preflightSequence({ steps: [...steps.slice(0, 4), { cmd: 'DET' }] }, permit, scene)
  for (const proposal of [prefix, wrong]) {
    const refs = proposal.steps.at(-1).expected
    assert.equal(refs.length, goals.length + 1)
    assert.notDeepEqual(refs, [...goals, { level: 1 }])
  }
  const copy = sequenceTrial(15)
  copy.task.goals[0].args[0].generation++
  copy.task.permit.prints.length = 0
  assert.equal(sequenceTrial(15).task.goals[0].args[0].generation, 1)
  assert.equal(sequenceTrial(15).task.permit.prints.length, 2)
  assert.throws(() => sequenceTrial(-1), RangeError)
})
