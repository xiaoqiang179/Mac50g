import { cases, initial, version } from './cases.mjs'
import { cases as english, version as englishVersion } from './cases-en.mjs'

// A shared Q number selects equipment and effects, never a question from
// another language. Reject an unknown selector before opening a test host.
const original = Object.freeze({ cases, version, language: 'zh-Hans' })
const companion = Object.freeze({ cases: english, version: englishVersion, language: 'en' })

export function sequenceSuite(language = 'zh-Hans') {
  if (language === 'zh-Hans') return original
  if (language === 'en') return companion
  throw RangeError('MAC50G_SEQUENCE_LANGUAGE must be zh-Hans or en')
}

// Independent grants and handwritten proposals are for offline acceptance only. Never expose them to the model or dispatch by case ID at runtime.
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
const size = d => '{' + d + ' ' + d + '}'

// The first two columns hold verified task inputs and one possible proposal. Numeric indices refer to inputs only within the test.
const examples = [
  [['83', '17', '12', '5'], [1, 2, '-', 3, 4, '+', '*']],
  [['1297', '37'], [1, 2, 'IDIV2']],
  [['84', '132'], [1, 2, 'DUP2', 'GCD', 'ROT', 'ROT', 'LCM']],
  [['0.7', '2.5'], [1, 'SIN', 2, 'LN', '+']],
  [['{2 5 8 11}', '{3 7 13 17}'], [1, 2, 'ADD']],
  [['[2 3 5]', '[7 11 13]'], [1, 2, 'DOT']],
  [['(3,4)', '(2,-5)'], [1, 2, '*']],
  [["'X^3+2*X'", "'X'"], [1, 2, 'DERIV']],
  [['[[2 3][5 7]]'], [1, 'DET']],
  [['[[2 4 6][1 3 5]]'], [1, 'DUP', 'TRAN']],
  [['[[1 2][3 4]]', '[[2 1][1 3]]'], [1, 2, '*']],
  [['[[1 2 3][2 4 6][0 1 1]]'], [1, 'DUP', 'DET', 'SWAP', 'RANK']],
  [['17'], [1, 'DUP', 'SQ', 'PR1', 'SWAP', 'DUP', 'SQ', '*', 'PR1'], [square, cube]],
  [[size(5)], [1, 'RANM', 'DET', 'PR1'], [det]],
  [[size(3)], [1, 'RANM', 'DUP', 'DET', 'SWAP', 'PR1', 'SWAP', 'PR1'], [matrix, det]],
  [[size(5)], [1, 'RANM', 'DUP', 'DET', 'PR1', 'SWAP', 'RANK', 'PR1'], [det, op('RANK', matrix)]],
]
export function fixture(index, language) {
  const { query: intent, randomSize } = sequenceSuite(language).cases[index]
  const [literals, proposal, prints = []] = examples[index]
  const inputs = literals.map(value => ({ value }))
  const permit = { intent, inputs, prints: structuredClone(prints.map(print)), generations: randomSize ? ['RANM'] : [],
    maxDepth: 10, maxKeys: 256, maxElements: 100 }
  const steps = proposal.map(v => typeof v === 'number' ? { push: inputs[v - 1].value } : { cmd: v })
  return { steps, permit }
}
