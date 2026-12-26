// Run with the isolated AgentEvaluationHostTests ROM and the built MCP and agent.
import assert from 'node:assert/strict'
import test from 'node:test'
import { entryKeys } from '../../packages/mac50g-agent/dist/src/rpn-entry.js'
import { createTrialController } from '../../packages/mac50g-agent/dist/src/sequence/controller.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { withHost } from '../host.mjs'

test('reject foreground input while a user assignment can replace the physical 2 key', async () => {
  // 93.0 is the unshifted 2 key. ASN lives only in this disposable ROM.
  const assign = ['nine', 'enter', 'nine', 'three', 'decimal', 'zero', 'enter', ...entryKeys('ASN')]
  await withHost(assign, async (client, edges) => {
    const user = ['leftShift', 'alpha']
    const expected = []
    async function tap(keys, directory) {
      const receipt = await client.callTool('press_keys', { keys, intervalMs: 300, holdMs: 60 })
      assert.deepEqual(receipt.accepted, keys)
      assert.equal(receipt.cancelled, false)
      expected.push(...keys.flatMap(key => ['>' + key, '<' + key]))
      const scene = await readSequenceSnapshot(client, { passive: true })
      assert.equal(scene.frame?.display?.text.split('\n')[1], directory)
      assert.deepEqual(edges().map(e => (e.down ? '>' : '<') + e.key), expected)
      return scene
    }

    for (const flag of ['1US', 'USR']) {
      const scene = await tap(user, '{HOME} ' + flag)
      assert.equal(scene.issue, 'not_main_stack')
      const trial = createTrialController({
        intent: 'Enter 2', provider: { name: 'script' }, openCalculator: async () => client,
        sequenceTrial: { revision: flag, ready: true }, turn: { current: () => true },
        sequenceReview: { confirm: async () => assert.fail('User keys cannot authorize a proposal') },
      }, [])
      const reply = await trial.execute({ id: flag, name: 'execute_sequence', arguments: { steps: [{ push: '2' }] } }, 1)
      assert.equal(reply.event.result.status, 'rejected')
      assert.equal(edges().length, expected.length)
    }
    // A manual press still runs the assignment. Exiting USER restores normal entry.
    const mapped = await tap(['two'], '{HOME} USR')
    assert.match(mapped.frame.display.text, /^1: 9$/m)
    const unlocked = await tap(user, '{HOME}')
    assert.equal(unlocked.stack.levels[0].value, '9')
    const normal = await tap(['two', 'enter'], '{HOME}')
    assert.deepEqual(normal.stack.levels.map(level => level.value), ['2', '9'])
  })
})
