import assert from 'node:assert/strict'
import test from 'node:test'
import { draftSequence } from '../../packages/mac50g-agent/dist/src/sequence/review.js'
import { cases } from './cases.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'

test('开放提案从序列收集输入，逐题对照独立编写的目标、生成和打印依赖', () => {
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

test('原话与补充绑定同一随机对象，审阅时区分两次打印的依赖顺序', () => {
  const intent = '生成一个随机 10*10矩阵并计算器行列式，然后打印出来\n打印原矩阵，结果到打印机'
  const steps = [{ push: '{10 10}' }, ...['RANM','DUP','DET','SWAP','PR1','SWAP','PR1'].map(cmd => ({ cmd }))]
  const draft = draftSequence(intent, { steps }, scene)
  assert.deepEqual(draft.prints, ['RANM({10 10})#1', 'DET(RANM({10 10})#1)'])
  assert.deepEqual(draft.goals, draft.prints.toReversed())
})

test('只把结构合法的操作送审，禁止删除旧层、整栈或屏幕打印、清栈和打包动作', () => {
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

test('操作摘要列出每次生成，即使生成的对象后来被丢弃或重复打印', () => {
  const steps = [{ push: '{2 3}' }, { cmd: 'RANM' }, { cmd: 'PR1' }, { cmd: 'DROP' },
    { cmd: 'RAND' }, { cmd: 'PR1' }, { cmd: 'PR1' }]
  const draft = draftSequence('试一下两个样本，保留原栈。', { steps }, scene)
  assert.deepEqual(draft.generations, ['RANM({2 3})#1', 'RAND()#2'])
  assert.deepEqual(draft.task.permit.generations, ['RANM', 'RAND'])
  assert.deepEqual(draft.prints, ['RANM({2 3})#1', 'RAND()#2', 'RAND()#2'])
  assert.deepEqual(draft.goals, ['RAND()#2'])
  assert.equal(draft.preservedDepth, 1)
})

test('草稿展示模型提出的参数与顺序，原话不决定数值和出现次数', () => {
  for (const [intent, steps, values] of [
    ['Square a dozen', [{ push: '12' }, { push: '12' }, { cmd: '*' }], ['12', '12']],
    ['Calculate two to the tenth power', [{ push: '2' }, { push: '10' }, { cmd: '^' }], ['2', '10']],
    ['把一小时换成秒', [{ push: '60' }, { keys: ['six'] }, { keys: ['zero', 'enter'] }, { cmd: '*' }], ['60', '60']],
    ['录入单位矩阵', [{ push: '[[1 0][0 1]]' }], ['[[1 0][0 1]]']],
    ['输入两个不同写法的二', [{ push: '+2' }, { keys: ['two', 'enter'] }], ['+2', '2']],
    // 即使抄错，草案也要如实展示用户将要批准的值。拒绝和一次性授权另在助手入口验证。
    ['录入 1.75', [{ push: '1' }], ['1']],
  ]) {
    const draft = draftSequence(intent, { steps }, scene)
    assert.deepEqual(draft.task?.permit.inputs, values.map(value => ({ value })), intent)
    assert.deepEqual(draft.steps, steps)
    assert.equal(draft.intent, intent)
  }
})
