// Run pnpm --dir tools eval:prepare before node --test tools/evals/plan.smoke.mjs.
import test from 'node:test'
import { rank } from './sequence/rom-assertions.mjs'
import { recoverReceipt, sameValueReplacement, stopAndPrint } from './sequence/cross-plan.mjs'

test('resume a 10×10 matrix task, print the matrix then rank, and verify the lost final receipt without reprinting', t => stopAndPrint(t, rank))
test('verify committed RANM and PR1 operations across turns and submit only the unfinished suffix', t => recoverReceipt(t, rank))
test('refuse resumption after manual deletion and reentry of the same value', sameValueReplacement)
