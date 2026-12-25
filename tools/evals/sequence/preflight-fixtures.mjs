import { cases, initial } from './cases.mjs'

// 只为离线验收提供独立许可和手写提案，既不进入模型上下文，也不在运行时按题号分派。
export const scene = {
  model: initial.model, rom: initial.rom, header: initial.header, ready: true,
  cas: { numeric: false, unbound: ['X'], variable: 'X' },
  stack: { depth: 1, levels: [{ level: 1, type: 'integer', value: String(initial.stack[0]) }] },
}
const input = { input: 1 }
const op = (cmd, ...args) => ({ cmd, args })
const matrix = { ...op('RANM', input), generation: 1 }
const det = op('DET', matrix)
const square = op('SQ', input)
const cube = op('*', input, square)
const print = target => ({ kind: 'object', target })
const size = d => ['{' + d + ' ' + d + '}', d + '×' + d]

// 前两列分别是已核实的原题输入和模型可提出的一组操作。数字索引只在测试内引用输入。
const examples = [
  [['83', '17', '12', '5'], [1, 2, '-', 3, 4, '+', '*']],
  [['1297', '37'], [1, 2, 'IDIV2']],
  [['84', '132'], [1, 2, 'DUP2', 'GCD', 'ROT', 'ROT', 'LCM']],
  [['0.7', '2.5'], [1, 'SIN', 2, 'LN', '+']],
  [['{2 5 8 11}', '{3 7 13 17}'], [1, 2, 'ADD']],
  [['[2 3 5]', '[7 11 13]'], [1, 2, 'DOT']],
  [[['(3,4)', '(3+4i)'], ['(2,-5)', '(2−5i)']], [1, 2, '*']],
  [[["'X^3+2*X'", 'X³+2X'], ["'X'", 'X']], [1, 2, 'DERIV']],
  [['[[2 3][5 7]]'], [1, 'DET']],
  [['[[2 4 6][1 3 5]]'], [1, 'DUP', 'TRAN']],
  [['[[1 2][3 4]]', '[[2 1][1 3]]'], [1, 2, '*']],
  [['[[1 2 3][2 4 6][0 1 1]]'], [1, 'DUP', 'DET', 'SWAP', 'RANK']],
  [['17'], [1, 'DUP', 'SQ', 'PR1', 'SWAP', 'DUP', 'SQ', '*', 'PR1'], [square, cube]],
  [[size(5)], [1, 'RANM', 'DET', 'PR1'], [det]],
  [[size(3)], [1, 'RANM', 'DUP', 'DET', 'SWAP', 'PR1', 'SWAP', 'PR1'], [matrix, det]],
  [[size(5)], [1, 'RANM', 'DUP', 'DET', 'PR1', 'SWAP', 'RANK', 'PR1'], [det, op('RANK', matrix)]],
]
export function fixture(index) {
  const { query: intent, randomSize } = cases[index]
  const [literals, proposal, prints = []] = examples[index]
  const inputs = literals.map(literal => {
    const [value, text] = Array.isArray(literal) ? literal : [literal, literal]
    return { value, source: { kind: 'user', start: intent.lastIndexOf(text), text } }
  })
  const permit = { intent, inputs, prints: prints.map(print), generations: randomSize ? ['RANM'] : [],
    maxDepth: 10, maxKeys: 256, maxElements: 100 }
  const steps = proposal.map(v => typeof v === 'number' ? { push: inputs[v - 1].value } : { cmd: v })
  return { steps, permit }
}
