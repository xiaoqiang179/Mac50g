import assert from 'node:assert/strict'
import { matrixRows } from '../../packages/mac50g-agent/dist/src/matrix.js'
import { expectedStack } from './cases.mjs'

export const matrix = text => matrixRows(text).map(row => row.map(Number))

// 对实测矩阵做 Bareiss 整数消元，独立于设备和模型的行列式读数。
export function determinant(matrix) {
  const rows = matrix.map(row => [...row])
  let previous = 1n
  let sign = 1n
  for (let k = 0; k < rows.length - 1; ++k) {
    const pivot = rows.findIndex((row, i) => i >= k && row[k] !== 0n)
    if (pivot < 0) return 0n
    if (pivot !== k) {
      const first = rows[k]
      rows[k] = rows[pivot]
      rows[pivot] = first
      sign *= -1n
    }
    for (let i = k + 1; i < rows.length; ++i) {
      for (let j = k + 1; j < rows.length; ++j) {
        rows[i][j] = (rows[k][k] * rows[i][j] - rows[i][k] * rows[k][j]) / previous
      }
    }
    previous = rows[k][k]
  }
  return sign * rows.at(-1).at(-1)
}

// 用整数消元独立核对实际样本，不依赖计划器或“随机矩阵满秩”的假设。
export function rank(matrix) {
  // 换行和消元只在副本上做，保留实测原矩阵用于后续纸带核对。
  const rows = matrix.map(row => [...row])
  let r = 0
  for (let col = 0; col < rows[0].length; col++) {
    const pivot = rows.findIndex((row, i) => i >= r && row[col] !== 0n)
    if (pivot === -1) continue
    const [base] = rows.splice(pivot, 1)
    rows.unshift(base)
    for (let i = ++r; i < rows.length; i++) {
      const factor = rows[i][col]
      if (factor) rows[i] = rows[i].map((n, j) => n * base[col] - base[j] * factor)
    }
  }
  return r
}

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
