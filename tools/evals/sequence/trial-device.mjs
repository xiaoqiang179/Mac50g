import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { CalculatorSession } from '../../packages/mac50g-agent/dist/src/calculator-session.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'

export const bytes = paper => Buffer.from(paper.rawBase64, 'base64')
export const taps = keys => keys.flatMap(key => ['>' + key, '<' + key])
export const edgeList = edges => edges().map(({ key, down }) => (down ? '>' : '<') + key)

export async function turnOff(client, depth = 1) {
  await client.callTool('press_keys', { keys: ['rightShift', 'on'], intervalMs: 300, holdMs: 60 })
  for (let i = 0; i < 40; i++) {
    await delay(100)
    const state = await client.callTool('get_status', {})
    if (state.shutdown && state.cpuIdle && !state.keyboardPending && !state.heldKeys.length) {
      assert.equal(state.stackDepth, depth)
      return
    }
  }
  assert.fail('The isolated calculator did not power off')
}

export async function unlocked(client) {
  const state = await client.callTool('get_status', {})
  assert.equal(state.inputLocked, false)
  assert.deepEqual(state.heldKeys, [])
}

// The test connection samples and drops new levels only between cases. It must never prepare a run or supplement tool results for the controller.
export async function inspect(client, restore = false) {
  await unlocked(client)
  const session = new CalculatorSession(client)
  await session.lock(30_000)
  try {
    const host = session.tools
    const read = async () => {
      const value = await readSequenceSnapshot(host, { intervalMs: 70, timeoutMs: 8500 })
      assert.equal(value.issue, undefined)
      assert.equal(value.device.ownerVerified, true)
      return value
    }
    let current = await read()
    while (restore && current.stack.depth > 1) {
      const prior = current
      const receipt = await host.callTool('press_keys', {
        sessionID: prior.device.sessionID, keys: ['backspace'], holdMs: 60, intervalMs: 180,
      })
      assert.deepEqual(receipt.accepted, ['backspace'])
      current = await read()
      assert.deepEqual(current.identities, prior.identities.slice(1))
      assert.deepEqual(current.paper, prior.paper)
    }
    return current
  } finally {
    await session.close()
    await unlocked(client)
  }
}
