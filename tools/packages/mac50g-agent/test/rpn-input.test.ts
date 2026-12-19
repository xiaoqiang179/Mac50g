import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkLimitProposal, rpnInput } from '../src/rpn-input.js'

test('从 RPN 输入还原表达式和条件，不代入或求值', () => {
  assert.deepEqual(rpnInput(['two', 'enter', 'three', 'multiply']), ['2*3'])
  assert.deepEqual(rpnInput(['variable', 'leftShift', 'squareRoot', 'four', 'subtract',
    'variable', 'enter', 'two', 'subtract', 'divide']), ['(X^2-4)/(X-2)'])
  assert.deepEqual(rpnInput(['variable', 'sine', 'variable', 'subtract', 'variable', 'enter', 'three', 'power',
    'divide', 'variable', 'enter', 'zero', 'rightShift', 'negate']), ['(SIN(X)-X)/X^3', 'X=0'])
  assert.equal(rpnInput(['enter', 'divide']), undefined)
  assert.equal(rpnInput(['one', 'enter', 'store']), undefined)
})

test('在发键前拦截原式改写和错趋近点，允许分批输入原式', () => {
  const request = { expression: 'COS(X)', variable: 'X', point: '3' }
  const numerator = ['variable', 'cosine']
  const ratio = [...numerator, 'variable', 'divide']
  const condition = ['variable', 'enter', 'three', 'rightShift', 'negate']
  assert.throws(() => checkLimitProposal(request, ratio))
  assert.throws(() => checkLimitProposal(request, [...ratio, ...condition]))
  assert.throws(() => checkLimitProposal(request, ['variable', 'enter', 'zero', 'rightShift', 'negate']))
  checkLimitProposal(request, [...numerator, ...condition])
  checkLimitProposal({ ...request, expression: 'COS(X)/X' }, numerator)
})
