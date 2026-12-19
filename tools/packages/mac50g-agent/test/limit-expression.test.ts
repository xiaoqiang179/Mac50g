import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canonicalExpression, parseLimit } from '../src/limit-expression.js'

test('原式只归一化等价括号和书写方式，不代入、约分或改变结合顺序', () => {
  assert.equal(canonicalExpression('((sin x−x))/x³'), '(SIN(X)-X)/X^3')
  assert.equal(canonicalExpression('(X²-4)/(X-2)'), '(X^2-4)/(X-2)')
  assert.equal(canonicalExpression('x-(t-u)'), 'X-(T-U)')
  assert.equal(canonicalExpression('x/(t/u)'), 'X/(T/U)')
  assert.equal(canonicalExpression('(-x)^2'), '(-X)^2')
  assert.equal(canonicalExpression('(x^2)^3'), '(X^2)^3')
  assert.equal(canonicalExpression('-x^2'), '-X^2')
  for (const malformed of ['sin(', 'y÷', 'f(x)', 'x t', 'x/2)', 'x'.repeat(513)]) {
    assert.equal(canonicalExpression(malformed), undefined)
  }
})

test('从原文提取趋近点和函数，允许条件在前，只在唯一变量时推断变量', () => {
  assert.deepEqual(parseLimit('用 lim 求 sin x 在 x 趋于 0 时的极限'), { expression: 'SIN(X)', variable: 'X', point: '0' })
  assert.deepEqual(parseLimit('求 sin(t)/t 在 0 处的极限。'), { expression: 'SIN(T)/T', variable: 'T', point: '0' })
  assert.deepEqual(parseLimit('计算极限：当 x 趋近 0 时，(sin(x)-x)/x^3 的极限。'),
    { expression: '(SIN(X)-X)/X^3', variable: 'X', point: '0' })
  assert.deepEqual(parseLimit('limit of cos(y) as y approaches -1.5'), { expression: 'COS(Y)', variable: 'Y', point: '-1.5' })
  for (const ambiguous of ['求sin(x)/x的极限', '求y在x趋于0时的极限', '求 x 在 x→1+ 的极限',
    '求 x 在 x→0 的左极限', '求 x 在 x→0 和 x→2 的极限', '求 x 在 x→π 的极限']) {
    assert.equal(parseLimit(ambiguous), undefined)
  }
})
