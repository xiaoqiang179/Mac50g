// Keep extra recovery turns out of the two-response measurements for the 16 successful replays.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { emptyHandbook } from '../../packages/mac50g-agent/dist/src/handbook-content.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { withHost } from '../host.mjs'
import { cases, expectedStack } from './cases.mjs'
import { finishArgs } from './finish-fixture.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'
import { matrix } from './rom-assertions.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'
import { bytes, edgeList, inspect, taps, unlocked } from './trial-device.mjs'

const execute = steps => ({ name: 'execute_sequence', arguments: { steps } })
const finish = (values, prints = 0) => ({ name: 'finish_task', arguments: finishArgs(values, prints) })
const values = snapshot => snapshot.stack.levels.map(x => x.value)

async function exercise(client, edges, index, script, fault) {
  const before = await inspect(client)
  assert.deepEqual(before.stack, scene.stack)
  const proposed = fixture(index)
  const { steps } = preflightSequence({ steps: proposed.steps }, proposed.permit, scene)
  const offset = edgeList(edges).length
  const requests = [], receipts = [], events = [], rounds = []
  const checkpoint = createCheckpoint()
  let injected = false
  const mcp = {
    listTools: signal => client.listTools(signal),
    async close() { throw Error('Cannot close the shared isolated host') },
    async callTool(name, args, signal) {
      if (name !== 'press_keys') return client.callTool(name, args, signal)
      requests.push(args.keys)
      const cut = requests.length === fault?.step
      const actual = cut && fault.partial ? { ...args, keys: args.keys.slice(0, 1) } : args
      const receipt = await client.callTool(name, actual, signal)
      receipts.push(receipt.accepted)
      if (!cut) return receipt
      // Confirm that the ROM handled the input under this lock before dropping its receipt.
      // Otherwise a write that never took effect could appear to demonstrate duplicate prevention.
      const observed = await readSequenceSnapshot({
        callTool: (tool, params, stop) => client.callTool(tool,
          tool === 'read_stack_snapshot' ? { ...params, token: args.token } : params, stop),
      }, { sessionID: before.device.sessionID })
      injected = !observed.issue && (fault.partial ? observed.device.modifiers === 1 : true)
      if (!fault.partial) throw Error('Test dropped a receipt after the write took effect')
      return receipt
    },
  }
  const provider = {
    name: 'script', model: 'fault-trial',
    async complete({ tools }) {
      await unlocked(client)
      const turn = rounds.length
      rounds.push({ tools: tools.map(t => t.name), edges: edgeList(edges).length - offset })
      const proposal = script[turn]
      assert.ok(proposal, 'Do not call the model after an interruption or unknown write')
      return { kind: 'tool_calls', calls: [{ ...proposal, id: 'attempt-' + (turn + 1) }] }
    },
  }
  const result = await runAssistant({
    provider, checkpoint, sequenceTrial: sequenceTrial(index), intent: cases[index].query,
    lookupHandbook: async () => emptyHandbook(['db_missing']), openCalculator: async () => mcp,
    options: { vision: true, maxIterations: script.length + 1 },
    onEvent: event => events.push(event),
  })
  await unlocked(client)
  assert.equal(rounds.length, script.length)
  assert.equal(injected, !!fault)
  assert.ok(rounds.every(r => !r.tools.some(name =>
    ['press_keys', 'execute_plan', 'hold_key', 'enter_number', 'enter_rpn'].includes(name))))
  const after = await inspect(client)
  assert.equal(before.device.sessionID, after.device.sessionID)
  assert.equal(before.identities[0], after.identities.at(-1))
  assert.equal(before.paper.paperID, after.paper.paperID)
  const replies = events.filter(e => e.type === 'tool_result' && e.name === 'execute_sequence').map(e => e.result)
  const actual = edgeList(edges).slice(offset)
  assert.deepEqual(actual, taps(receipts.flat()))
  // Even if the controller hides an unexpected write, raw receipts and transitions must contain only the approved segment.
  function checkPrefix(count) {
    const wanted = steps.slice(0, count).map(s => s.keys)
    assert.deepEqual(requests, wanted)
    assert.equal(checkpoint.snapshot().completed, fault ? count - 1 : count)
    if (fault?.partial) wanted[count - 1] = ['leftShift']
    assert.deepEqual(receipts, wanted)
  }
  return { before, after, rounds, result, replies, checkPrefix }
}

test('the isolated ROM runs only corrected steps after rejection and allows only claim correction after a bad answer', async () => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const { steps } = fixture(8)
    const corrected = await exercise(client, edges, 8, [
      execute([steps[0], { cmd: 'DETX' }]), execute(steps), finish(['999']), finish(['-1']),
    ])
    assert.deepEqual(corrected.replies.map(r => r.status), ['rejected', 'completed'])
    assert.equal(corrected.replies[0].error.inputSent, false)
    assert.equal(corrected.rounds[1].edges, 0)
    assert.ok(corrected.rounds.slice(2).every(r =>
      r.tools.includes('finish_task') && !r.tools.includes('execute_sequence')))
    assert.equal(corrected.result.verified, true)
    assert.equal(corrected.result.completion, 'complete')
    assert.ok(!corrected.result.answer.includes('999'))
    corrected.checkPrefix(2)
    assert.deepEqual(values(corrected.after), ['-1', '73'])
    assert.deepEqual(corrected.after.paper, corrected.before.paper)
    await inspect(client, true)

    // Reject reentry of the original matrix in the second segment. A forged raw key call cannot enable fallback.
    const prefix = fixture(11).steps.slice(0, 3)
    const refused = await exercise(client, edges, 11, [
      execute(prefix), execute(prefix), { name: 'press_keys', arguments: { keys: ['backspace'] } },
    ])
    assert.deepEqual(refused.replies.map(r => r.status), ['completed', 'rejected'])
    assert.equal(refused.replies[1].error.inputSent, false)
    assert.equal(refused.result.verified, false)
    refused.checkPrefix(3)
    const [det, original, old] = values(refused.after)
    assert.equal(det, '0')
    assert.deepEqual(matrix(original), cases[11].once[0])
    assert.equal(old, '73')
    assert.deepEqual(refused.after.paper, refused.before.paper)
  })
})

test('lost print or generation receipts and partial input stop the isolated ROM run without another model call', async () => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    for (const [index, fault] of [[12, { step: 4 }], [13, { step: 2 }], [12, { step: 3, partial: true }]]) {
      const { before, after, result, replies, checkPrefix } = await exercise(client, edges, index,
        [execute(fixture(index).steps)], fault)
      assert.equal(result.verified, false)
      assert.equal(replies.length, 1)
      assert.equal(replies[0].executed, fault.step - 1)
      assert.equal(replies[0].error.inputSent, fault.partial ? true : null)
      assert.equal(replies[0].status, fault.partial ? 'interrupted' : 'unknown')
      assert.equal(result.status, fault.partial ? 'partial' : 'unknown')
      checkPrefix(fault.step)
      if (fault.partial) {
        assert.deepEqual(values(after), ['17', '17', '73'])
        assert.equal(after.device.modifiers, 1)
        assert.deepEqual(after.paper, before.paper)
      } else if (index === 12) {
        assert.deepEqual(values(after), ['289', '17', '73'])
        assert.deepEqual(bytes(after.paper), Buffer.concat([bytes(before.paper), Buffer.from('289\r\n')]))
      } else {
        assert.equal(after.stack.depth, 2)
        assert.ok(expectedStack(cases[index], matrix(values(after)[0])))
        assert.deepEqual(after.paper, before.paper)
      }
      // Only left shift was accepted. Preserve the modifier state without sending recovery keys.
      if (!fault.partial) await inspect(client, true)
    }
  })
})
