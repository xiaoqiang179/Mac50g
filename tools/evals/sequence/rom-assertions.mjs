import assert from 'node:assert/strict'
import { matrixRows } from '../../packages/mac50g-agent/dist/src/planning/matrix-literal.js'
import { expectedStack } from './cases.mjs'

export const matrix = text => matrixRows(text).map(row => row.map(Number))

export function verifyFinal(task, stack, generated) {
  // 随机题用该步刚生成的实际矩阵独立算行列式和秩。同一宿主内随机状态会跨题推进。
  const expected = expectedStack(task, generated)
  assert.ok(expected, task.id + ' 随机矩阵尺寸或元素错误')
  assert.equal(stack.depth, expected.length + 1, task.id)
  expected.forEach((wanted, i) => {
    const { type, value } = stack.levels[expected.length - 1 - i]
    const label = task.id + ' 第 ' + (expected.length - i) + ' 层'
    if (Array.isArray(wanted)) {
      assert.equal(type, 'matrix', label)
      assert.deepEqual(matrix(value), wanted, label)
    } else if (wanted.list) {
      assert.equal(type, 'list', label)
      assert.equal(value, '{' + wanted.list.join(' ') + '}', label)
    } else if (wanted.complex) {
      assert.equal(type, 'complex', label)
      assert.equal(value, '(' + wanted.complex.join(',') + ')', label)
    } else if (wanted.algebraic) {
      assert.equal(type, 'algebraic', label)
      assert.equal(value, "'" + wanted.algebraic + "'", label)
    } else if (Number.isInteger(wanted)) {
      assert.equal(type, 'integer', label)
      assert.equal(value, String(wanted), label)
    } else {
      assert.equal(type, 'real', label)
      assert.ok(Math.abs(Number(value) - wanted) <= 1e-10, label)
    }
  })
}
