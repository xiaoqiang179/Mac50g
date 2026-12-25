import assert from 'node:assert/strict'
import test from 'node:test'
import { draftSequence } from '../../packages/mac50g-agent/dist/src/sequence/review.js'
import { cases } from './cases.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'

test('开放提案仅从原话和设备状态求出处，逐题对照独立编写的目标、生成和打印依赖', () => {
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

test('拒绝伪造来源、截取局部值、重复录入、套用尺寸、越权发键或扩大输出范围', () => {
  for (const [intent, ops] of [
    ['输入 3', ['4']], ['录入 1.75', ['1']], ['输入 -3', ['3']], ['输入 31', ['3']],
    ['录入 3', ['3','3']], ['录入 {3 4}', ['3']], ['录入 10×12 列表', ['{10 10}']],
    ['读出 4，不要执行', ['4']], ['输入 3', ['3','PR1']], ['录入 3', ['3','DROP']],
    ['输入 3 并删除变量', ['3']], ['生成一个随机数', ['RAND','RAND']],
    ['输入 3', ['3','+']], ['录入 3 并打印整个栈', ['3','PRST']],
    ['录入 3', ['3','CLEAR']], ['录入 3', [{ keys: ['three','enter','enter'] }]],
  ]) {
    const steps = ops.map(v => typeof v === 'object' ? v : /^[0-9{]/.test(v) ? { push: v } : { cmd: v })
    const draft = draftSequence(intent, { steps }, scene)
    assert.equal(draft.result?.status, 'rejected', intent + ' ' + JSON.stringify(ops))
    assert.equal(draft.result.error.inputSent, false)
    assert.equal(draft.task, undefined)
  }
})

test('英文序数与普通整数同值时，结构化录入和原始按键各占一个完整出处', () => {
  const intent = 'Raise 2 to the 2nd power'
  for (const exponent of [{ push: '2' }, { keys: ['two', 'enter'] }]) {
    const steps = [{ push: '2' }, exponent, { cmd: '^' }]
    const draft = draftSequence(intent, { steps }, scene)
    assert.deepEqual(draft.task?.permit.inputs, [
      { value: '2', source: { kind: 'user', text: '2', start: intent.indexOf('2') } },
      { value: '2', source: { kind: 'user', text: '2nd', start: intent.indexOf('2nd') } },
    ])
    for (const wrong of ['the 2nd power', 'Raise 2 to the 2th power', 'Raise 2 to the X2nd power']) {
      const rejected = draftSequence(wrong, { steps }, scene)
      assert.equal(rejected.result?.error.step, 2, wrong)
      assert.equal(rejected.result.error.inputSent, false)
    }
  }
})
