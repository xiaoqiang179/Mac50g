import { fixture, scene, sequenceSuite } from './preflight-fixtures.mjs'

const [a, b, c, d] = [1, 2, 3, 4].map(input => ({ input }))
const op = (cmd, ...args) => ({ cmd, args })
const division = output => ({ ...op('IDIV2', a, b), output })
const matrix = { ...op('RANM', a), generation: 1 }
const square = op('SQ', a)

// For isolated evaluation only, derive new-level dependencies top down from the request, independently of the proposal.
// Equal values can come from different operations. Multiple random targets must refer to the same generation.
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

export function sequenceTrial(index, language) {
  if (!Number.isInteger(index) || !goals[index]) throw RangeError('Unknown sequence test case')
  const suite = sequenceSuite(language)
  const { id } = suite.cases[index]
  // Give each turn a separate grant so changing print counts or inputs cannot affect other cases.
  return structuredClone({
    task: { permit: fixture(index, suite.language).permit, goals: goals[index] },
    revision: suite.language === 'en' ? suite.version + ':' + id : id, ready: true, cas: scene.cas,
  })
}
