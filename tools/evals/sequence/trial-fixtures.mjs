import { cases } from './cases.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'

const [a, b, c, d] = [1, 2, 3, 4].map(input => ({ input }))
const op = (cmd, ...args) => ({ cmd, args })
const division = output => ({ ...op('IDIV2', a, b), output })
const matrix = { ...op('RANM', a), generation: 1 }
const square = op('SQ', a)

// 只在隔离评测端使用。按题意写出每个新增层的依赖，从栈顶开始，不借提案推断目标。
// 同值不代表同一次计算，例如随机题的多个目标必须引用同一次生成。
const goals = [
  [op('*', op('-', a, b), op('+', c, d))],
  [division(2), division(1)],
  [op('LCM', a, b), op('GCD', a, b)],
  [op('+', op('SIN', a), op('LN', b))],
  [op('ADD', a, b)],
  [op('DOT', a, b)],
  [op('*', a, b)],
  [op('DERIV', a, b)],
  [op('DET', a)],
  [op('TRAN', a), a],
  [op('*', a, b)],
  [op('RANK', a), op('DET', a)],
  [op('*', a, square), square],
  [op('DET', matrix)],
  [op('DET', matrix), matrix],
  [op('RANK', matrix), op('DET', matrix)],
]

export function sequenceTrial(index) {
  if (!Number.isInteger(index) || !goals[index]) throw RangeError('未知的序列测试题')
  // 每轮有独立的授权副本，避免变更打印次数或输入后污染其它题目。
  return structuredClone({
    task: { permit: fixture(index).permit, goals: goals[index] },
    revision: cases[index].id, ready: true, cas: scene.cas,
  })
}
