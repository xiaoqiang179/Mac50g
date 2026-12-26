// Use only the private calculator created by withHost. Keep the user app and live models disconnected.
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { CalculatorSession } from '../packages/mac50g-agent/dist/src/calculator-session.js'
import { clearStack } from '../packages/mac50g-agent/dist/src/clear-stack.js'
import { requireReady } from '../packages/mac50g-agent/dist/src/key-readback.js'
import { withHost } from './host.mjs'
import { conversation, squareTrial, values } from './sequence/cross-turn.mjs'
import { edgeList, inspect, taps } from './sequence/trial-device.mjs'

test('separate approval to clear the stack invalidates the previous task across turns', async () => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const { checkpoint, turn } = conversation(client, edges)
    const trial = squareTrial('before-clear')
    const before = await turn(trial, { steps: [{ push: '73' }] })
    assert.deepEqual(values(before), ['73', '73'])
    const offset = edgeList(edges).length
    let confirmations = 0
    // Check both current levels again. Neither an interrupted plan nor a model claim authorizes clearing.
    const result = await runAssistant({
      checkpoint, intent: '清空栈', sequenceTrial: { revision: 'clear', ready: true },
      openCalculator: async () => client,
      provider: { name: 'script', async complete() { assert.fail('An explicit clear must bypass the model') } },
      async confirmClear({ depth, preview }) {
        confirmations++
        assert.equal(depth, 2)
        assert.deepEqual(preview, ['73', '73'])
        assert.equal((await client.callTool('get_status', {})).inputLocked, true)
        return true
      },
    })
    assert.equal(confirmations, 1)
    assert.equal(result.verified, true, result.answer)
    assert.deepEqual(result.keys, ['soft6'])
    assert.deepEqual(values(await inspect(client)), [])
    await turn(trial, { resume: true })
    assert.deepEqual(edgeList(edges).slice(offset), taps(['soft6']))
  })
})

test('clearing the isolated stack needs separate approval and sends no keys after refusal, expiry, or a stack change', async t => {
  await withHost(['seven', 'three', 'enter', 'four', 'two', 'enter'], async (client, edges) => {
    const events = () => edges().map(e => (e.down ? '>' : '<') + e.key)
    const read = async () => {
      const status = await requireReady(client)
      const stack = []
      for (let level = 1; level <= status.stackDepth; level++) {
        stack.push((await client.callTool('read_stack', { level })).text)
      }
      return stack
    }
    const run = confirmClear => runAssistant({
      intent: '清空栈', confirmClear, openCalculator: async () => client,
      sequenceReview: { async confirm() { assert.fail('Clearing the stack needs separate confirmation') } },
      provider: { name: 'unused', async complete() { assert.fail('Clearing the stack must bypass the model') } },
    })
    assert.deepEqual(await read(), ['42', '73'])
    let offered
    const denied = await run(async request => {
      offered = request
      return false
    })
    assert.deepEqual(offered?.preview, ['42', '73'], denied.answer)
    assert.equal(denied.verified, false)
    assert.match(denied.answer, /拒绝/)
    assert.deepEqual(events(), [])

    // Shorten the approval window and acquire the lock through the session. Late confirmation must send no keys.
    const session = new CalculatorSession(client)
    await session.lock(30_000)
    try {
      const expired = await clearStack(session.tools, async () => {
        await delay(30)
        return true
      }, undefined, 5)
      assert.equal(expired.verified, false)
      assert.match(expired.answer, /失效/)
      assert.deepEqual(events(), [])
      assert.deepEqual(await read(), ['42', '73'])

      // The fixture increments the top during review without changing depth. Only its two keys are allowed.
      const changed = await clearStack(session.tools, async () => {
        await session.tools.callTool('press_keys', { keys: ['one', 'add'], intervalMs: 300, holdMs: 60 })
        await requireReady(client)
        return true
      })
      assert.equal(changed.verified, false)
      assert.match(changed.answer, /变化/)
      assert.deepEqual(changed.keys, [])
      assert.deepEqual(await read(), ['43', '73'])
      assert.deepEqual(events(), ['>one', '<one', '>add', '<add'])
    } finally {
      await session.close()
    }

    const start = events().length
    let approval
    const approved = await run(async ({ depth, preview }) => {
      approval = { depth, preview, locked: (await client.callTool('get_status', {})).inputLocked }
      return true
    })
    assert.deepEqual(approval, { depth: 2, preview: ['43', '73'], locked: true }, approved.answer)
    assert.equal(approved.verified, true, approved.answer)
    assert.deepEqual(approved.keys, ['soft6'])
    assert.deepEqual(events().slice(start), ['>soft6', '<soft6'])
    assert.deepEqual(await read(), [])
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    t.diagnostic(approved.answer)
  })
})
