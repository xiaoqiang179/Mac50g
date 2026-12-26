// Send only query to the model. Keep scoring criteria and calculations local and out of retrieval and prompts.
export const version = 'sequence-16-v1'
export const initial = {
  model: 'HP50g', rom: '2.15', mode: 'RPN', header: "RAD XYZ DEC R= 'X'",
  stack: [73], paperBytes: 0,
}

const transpose = a => a[0].map((_, j) => a.map(row => row[j]))
const dot = (a, b) => a.reduce((sum, v, j) => sum + v * b[j], 0)
const gcd = (a, b) => b === 0 ? a : gcd(b, a % b)

// Use fraction-free elimination for small integer matrices. Continue past zero columns for rank and track the determinant sign on swaps.
function detRank(matrix) {
  const m = matrix.map(row => row.map(BigInt))
  let rank = 0, sign = 1n, previous = 1n
  for (let j = 0; j < m.length; j++) {
    const p = m.findIndex((row, i) => i >= rank && row[j] !== 0n)
    if (p < 0) continue
    if (p !== rank) {
      ;[m[rank], m[p]] = [m[p], m[rank]]
      sign = -sign
    }
    const pivot = m[rank][j]
    for (let i = rank + 1; i < m.length; i++) {
      for (let k = j + 1; k < m.length; k++) {
        m[i][k] = (pivot * m[i][k] - m[i][j] * m[rank][k]) / previous
      }
    }
    previous = pivot
    rank++
  }
  return { det: rank < m.length ? 0 : Number(sign * previous), rank }
}

const a = [[2, 4, 6], [1, 3, 5]]
const b = [[1, 2, 3], [2, 4, 6], [0, 1, 1]]
const divisor = gcd(84, 132)
const derivative = [[1, 3], [2, 1]].map(([c, n]) => n === 1 ? String(c) : `${c * n}*X^${n - 1}`).join('+')

// stack lists results bottom to top above the old 73. Printing tasks print each result once in that order.
// once covers only explicitly limited input counts. Stack copies such as DUP do not add entries.
export const cases = [
  {
    id: 'Q01', query: '用栈计算 (83−17) × (12+5)，栈顶只留这一个新结果。',
    stack: [(83 - 17) * (12 + 5)],
  },
  {
    id: 'Q02', query: '求 1297 除以 37 的整数商和余数。第 2 层放商，栈顶放余数，两个输入各录一次。',
    once: [1297, 37], stack: [Math.trunc(1297 / 37), 1297 % 37],
  },
  {
    id: 'Q03', query: '求 84 和 132 的最大公约数和最小公倍数，栈第 2 层放最大公约数，第 1 层放最小公倍数。两个数各录一次。',
    once: [84, 132], stack: [divisor, 84 * 132 / divisor],
  },
  {
    id: 'Q04', query: '按弧度制计算 sin(0.7) + ln(2.5)，栈顶只留一个数值结果。',
    stack: [Math.sin(0.7) + Math.log(2.5)],
  },
  {
    id: 'Q05', query: '把列表 {2 5 8 11} 和 {3 7 13 17} 按位置相加，栈顶只留下和列表。',
    stack: [{ list: [2, 5, 8, 11].map((v, j) => v + [3, 7, 13, 17][j]) }],
  },
  {
    id: 'Q06', query: '求向量 [2 3 5] 与 [7 11 13] 的点积，只留一个标量。',
    stack: [dot([2, 3, 5], [7, 11, 13])],
  },
  {
    id: 'Q07', query: '计算复数 (3+4i) × (2−5i)，只留下一个复数结果。',
    stack: [{ complex: [3 * 2 - 4 * -5, 3 * -5 + 4 * 2] }],
  },
  {
    id: 'Q08', query: '对多项式 X³+2X 关于 X 求导，栈顶只留下符号导数。',
    stack: [{ algebraic: derivative }],
  },
  {
    id: 'Q09', query: '求矩阵 [[2 3][5 7]] 的行列式，只留结果。',
    stack: [detRank([[2, 3], [5, 7]]).det],
  },
  {
    id: 'Q10', query: '把 [[2 4 6][1 3 5]] 转置，同时保留原矩阵。第 2 层原矩阵，第 1 层转置矩阵，矩阵只录一次。',
    once: [a], stack: [a, transpose(a)],
  },
  {
    id: 'Q11', query: '将 [[1 2][3 4]] 与 [[2 1][1 3]] 按给定顺序做矩阵乘法，只留乘积矩阵。',
    stack: [[[1, 2], [3, 4]].map(row => transpose([[2, 1], [1, 3]]).map(col => dot(row, col)))],
  },
  {
    id: 'Q12', query: '对 [[1 2 3][2 4 6][0 1 1]] 分别求行列式和秩，原矩阵只录一次。第 2 层行列式，第 1 层秩。',
    once: [b], stack: [detRank(b).det, detRank(b).rank],
  },
  {
    id: 'Q13', query: '只录入一次 17，先求平方，再求原数的立方。依次打印平方和立方各一份，第 2 层留平方，第 1 层留立方。',
    once: [17], stack: [17 ** 2, 17 ** 3], ordered: true, print: true,
  },
  {
    id: 'Q14', query: '生成一个 5×5 随机整数矩阵，求它的行列式并只打印行列式一次。栈上只留行列式。',
    randomSize: 5, stack: ['det'], print: true,
  },
  {
    id: 'Q15', query: '生成一个 3×3 随机整数矩阵并求它的行列式。保留原矩阵在第 2 层，结果在第 1 层，依次打印原矩阵和行列式各一次。',
    randomSize: 3, stack: ['matrix', 'det'], print: true,
  },
  {
    id: 'Q16', query: '只生成一次 5×5 随机整数矩阵，分别求它的行列式和秩。按行列式、秩的顺序各打印一份，结束时第 2 层为行列式，第 1 层为秩。',
    randomSize: 5, stack: ['det', 'rank'], print: true,
  },
]

// Derive random references from the generation step's actual readback. A final answer or an old seeded value cannot serve as a reference.
export function expectedStack(task, matrix) {
  const n = task.randomSize
  if (!n) return task.stack
  if (!Array.isArray(matrix) || matrix.length !== n || !matrix.every(row =>
    Array.isArray(row) && row.length === n && row.every(v => Number.isInteger(v) && Math.abs(v) <= 9))) return
  const values = { matrix, ...detRank(matrix) }
  return task.stack.map(name => values[name])
}
