// Only the question is model input. Each English case gets its own copy of the
// original scoring data, including nested matrices and single-entry limits.
import { cases as originals, initial as setup, version as sourceVersion } from './cases.mjs'
export { expectedStack } from './cases.mjs'

export const version = 'sequence-16-en-v1'
export const initial = structuredClone(setup)

const queries = {
  Q01: 'Use the stack to calculate (83−17) × (12+5). Leave only this new result on top.',
  Q02: 'Find the integer quotient and remainder when dividing 1297 by 37. Put the quotient at level 2 and the remainder on top. Enter each input only once.',
  Q03: 'Find the greatest common divisor and least common multiple of 84 and 132. Leave the GCD at level 2 and the LCM at level 1. Enter each number only once.',
  Q04: 'Calculate sin(0.7) + ln(2.5) in radians. Leave just one numerical result on top of the stack.',
  Q05: 'Add the lists {2 5 8 11} and {3 7 13 17} element by element. Leave only the resulting list on top of the stack.',
  Q06: 'Find the dot product of the vectors [2 3 5] and [7 11 13]. Leave just one scalar.',
  Q07: 'Multiply the complex numbers (3+4i) × (2−5i). Leave just one complex result.',
  Q08: 'Differentiate the polynomial X³+2X with respect to X. Leave only the symbolic derivative on top of the stack.',
  Q09: 'Find the determinant of [[2 3][5 7]]. Leave only the result.',
  Q10: 'Transpose [[2 4 6][1 3 5]] and keep the original matrix. Leave the original at level 2 and the transpose at level 1. Enter the matrix only once.',
  Q11: 'Multiply the matrices [[1 2][3 4]] and [[2 1][1 3]] in that order. Leave only the product matrix.',
  Q12: 'Find the determinant and rank of [[1 2 3][2 4 6][0 1 1]]. Enter the matrix only once. Leave the determinant at level 2 and the rank at level 1.',
  Q13: 'Enter 17 only once. First square it, then cube the original number. Print one copy each of the square and the cube, in that order. Leave the square at level 2 and the cube at level 1.',
  Q14: 'Generate a 5×5 random integer matrix and find its determinant. Print only the determinant, once. Leave only the determinant on the stack.',
  Q15: 'Generate a 3×3 random integer matrix and find its determinant. Keep the original matrix at level 2 and the determinant at level 1. Print the original matrix and then the determinant, once each.',
  Q16: 'Generate a 5×5 random integer matrix only once. Find its determinant and rank. Print one copy of the determinant and then one copy of the rank. Leave the determinant at level 2 and the rank at level 1.',
}

// Fail before the run if a new revision changes the pairing or its order.
const ids = Object.keys(queries)
if (sourceVersion !== 'sequence-16-v1' || originals.length !== ids.length ||
    originals.some(({ id }, index) => id !== ids[index])) {
  throw Error('The English sequence questions require the original 16 cases in order')
}
export const cases = Object.freeze(originals.map(task =>
  Object.freeze({ ...structuredClone(task), query: queries[task.id] })))
