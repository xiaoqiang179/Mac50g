import assert from 'node:assert/strict'
import { CalculatorSession } from '../../packages/mac50g-agent/dist/src/calculator-session.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { withHost } from '../host.mjs'
import { fixture } from './preflight-fixtures.mjs'
import { matrix } from './rom-assertions.mjs'
import { bytes, edgeList, inspect, taps } from './trial-device.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'
import { cmd, conversation, limits, squareTrial, values } from './cross-turn.mjs'

const setup = ['seven', 'three', 'enter']
const print = level => ({ kind: 'object', target: { level } })

function rankTrial(n, keep) {
  const text = n + '×' + n
  const intent = '生成 ' + text + ' 随机整数矩阵，求秩' + (keep ? '，同时保留原矩阵。' : '。')
  const value = '{' + n + ' ' + n + '}'
  const inputs = [{ value }]
  const generated = { cmd: 'RANM', args: [{ input: 1 }], generation: 1 }
  const goals = [{ cmd: 'RANK', args: [generated] }]
  if (keep) goals.push(generated)
  return {
    trial: { revision: 'rank-' + n, ready: true,
      task: { permit: { ...limits, intent, inputs, generations: ['RANM'] }, goals } },
    steps: [{ push: value }, cmd('RANM'), ...(keep ? [cmd('DUP')] : [])],
  }
}

function checkMatrix(value, n, rank) {
  const rows = matrix(value)
  assert.equal(rows.length, n)
  assert.ok(rows.every(row => row.length === n && row.every(x => Number.isInteger(x) && -9 <= x && x <= 9)))
  // Compute the actual rank independently because it may be deficient. Compare paper by real CR LF boundaries, ignoring display wrapping.
  const expected = String(rank(rows.map(row => row.map(BigInt))))
  const printed = '[' + rows.map(row => '[ ' + row.join(' ') + ' ]').join('\r\n ') + ']\r\n'
  return { expected, printed }
}

export async function stopAndPrint(t, rank) {
  await withHost(setup, async (client, edges) => {
    const { trial, steps } = rankTrial(10, true)
    const { checkpoint, turn } = conversation(client, edges)
    const base = await inspect(client)
    const stopped = await turn(trial, { steps, cancel: true })
    assert.equal(checkpoint.snapshot().completed, 3)
    const [original] = values(stopped)
    assert.deepEqual(values(stopped), [original, original, '73'])
    const { expected, printed } = checkMatrix(original, 10, rank)
    const complete = await turn(trial, { resume: true, steps: [cmd('RANK')], claim: [expected, original] })
    assert.equal(checkpoint.snapshot().completed, 4)
    assert.deepEqual(values(complete), [expected, original, '73'])
    assert.deepEqual(complete.identities.slice(1), [stopped.identities[0], base.identities[0]])
    assert.deepEqual(complete.paper, base.paper)

    // Grant fresh read access to both objects still in place. A reference cannot transfer the old RANM permission.
    const stack = complete.identities.slice(0, 2).map((identity, i) => ({ level: i + 1, identity, access: 'read' }))
    const intent = '请按矩阵、秩的顺序各打印一次，结束后保留之前的层序。'
    const printing = { revision: 'print-matrix-rank', ready: true, reference: trial.revision,
      task: { permit: { ...limits, intent, stack, inputs: [], prints: [print(2), print(1)] }, goals: [] } }
    const lost = await turn(printing, { steps: ['SWAP', 'PR1', 'SWAP', 'PR1'].map(cmd), lose: true })
    assert.deepEqual(lost.identities, complete.identities)
    assert.deepEqual(bytes(lost.paper), Buffer.concat([bytes(base.paper), Buffer.from(printed + expected + '\r\n')]))
    await turn(printing, { resume: true, claim: [], prints: 2 })
    assert.equal(checkpoint.snapshot().completed, 4)
    await turn(printing, { resume: true })
    t.diagnostic('Only RANK ran after the stop. Printed all 100 entries and rank ' + expected + ' once in order. No new transitions after the lost final receipt.')
  })
}

export async function recoverReceipt(t, rank) {
  await withHost(setup, async (client, edges) => {
    const { trial, steps } = rankTrial(3, false)
    const { checkpoint, turn } = conversation(client, edges)
    const base = await inspect(client)
    const lost = await turn(trial, { steps, lose: true })
    assert.equal(checkpoint.snapshot().completed, 1)
    const { expected } = checkMatrix(values(lost)[0], 3, rank)
    const complete = await turn(trial, { resume: true, steps: [cmd('RANK')], claim: [expected] })
    assert.equal(checkpoint.snapshot().completed, 3)
    assert.deepEqual(values(complete), [expected, '73'])
    assert.equal(complete.identities[1], base.identities[0])
    assert.deepEqual(complete.paper, base.paper)
    await turn(trial, { resume: true })
    await inspect(client, true)

    // The first print took effect. Allow only the remaining calculation and second print, and include the verified first print in the final claim.
    const ordered = sequenceTrial(12)
    const proposal = fixture(12).steps
    const first = await turn(ordered, { steps: proposal.slice(0, 4), lose: true })
    assert.deepEqual(values(first), ['289', '17', '73'])
    assert.deepEqual(bytes(first.paper), Buffer.from('289\r\n'))
    const last = await turn(ordered, { resume: true, steps: proposal.slice(4), claim: ['4913', '289'], prints: 2 })
    assert.equal(checkpoint.snapshot().completed, proposal.length)
    assert.deepEqual(values(last), ['4913', '289', '73'])
    assert.deepEqual(last.identities.slice(1), [first.identities[0], base.identities[0]])
    assert.deepEqual(bytes(last.paper), Buffer.from('289\r\n4913\r\n'))
    await turn(ordered, { resume: true })
    t.diagnostic('After lost RANM and first PR1 receipts, only the rank or the cube and second print ran, respectively.')
  })
}

export async function sameValueReplacement() {
  await withHost(setup, async (client, edges) => {
    const trial = squareTrial('same-value')
    const { turn } = conversation(client, edges)
    const prior = await turn(trial, { steps: [{ push: '73' }] })
    assert.deepEqual(values(prior), ['73', '73'])
    const session = new CalculatorSession(client)
    const offset = edgeList(edges).length
    const keys = ['backspace', ...setup]
    await session.lock(30_000)
    try {
      const result = await session.tools.callTool('press_keys', {
        keys, sessionID: prior.device.sessionID, intervalMs: 240, holdMs: 60,
      })
      assert.deepEqual(result.accepted, keys)
      // The receipt proves only queueing. Releasing the lock too early could cancel pending manual input.
      const stable = await readSequenceSnapshot(session.tools, { sessionID: prior.device.sessionID })
      assert.equal(stable.issue, undefined)
      assert.equal(stable.device.inputRevision, prior.device.inputRevision + keys.length)
    } finally {
      await session.close()
    }
    // The bytes and display match after manual deletion and reentry. The actual input revision must still invalidate the old task.
    const next = await inspect(client)
    assert.deepEqual(edgeList(edges).slice(offset), taps(keys))
    assert.equal(next.device.sessionID, prior.device.sessionID)
    assert.equal(next.device.inputRevision, prior.device.inputRevision + keys.length)
    assert.deepEqual(next.identities, prior.identities)
    assert.deepEqual(next.frame.pixels, prior.frame.pixels)
    assert.deepEqual(next.paper, prior.paper)
    await turn(trial, { resume: true })
  })
}
