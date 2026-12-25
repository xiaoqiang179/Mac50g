// 先运行 pnpm --dir tools eval:prepare，再执行 node --test tools/evals/plan.smoke.mjs。
import test from 'node:test'
import { rank } from './sequence/rom-assertions.mjs'
import { recoverReceipt, sameValueReplacement, stopAndPrint } from './sequence/cross-plan.mjs'

test('序列跨轮停止后续算 10×10 矩阵，按序打印原矩阵和秩，末份丢包只复核', t => stopAndPrint(t, rank))
test('序列跨轮复核已生效的 RANM 和中途 PR1，只提交未完成的后缀', t => recoverReceipt(t, rank))
test('序列跨轮人工删除并重录同一个数后拒绝恢复旧任务', sameValueReplacement)
