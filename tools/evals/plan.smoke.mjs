// 先运行 pnpm --dir tools eval:prepare，再执行 node --test tools/evals/plan.smoke.mjs。
import test from 'node:test'
import { recoverReceipt, sameValueReplacement, stopAndPrint } from './sequence/cross-plan.mjs'

// 用整数消元独立核对实际样本，不依赖计划器或“随机矩阵满秩”的假设。
function rank(rows) {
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

test('序列跨轮停止后续算 10×10 矩阵，按序打印原矩阵和秩，末份丢包只复核', t => stopAndPrint(t, rank))
test('序列跨轮复核已生效的 RANM 和中途 PR1，只提交未完成的后缀', t => recoverReceipt(t, rank))
test('序列跨轮人工删除并重录同一个数后拒绝恢复旧任务', sameValueReplacement)
