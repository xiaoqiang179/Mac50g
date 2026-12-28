// Run with node --test tools/evals/sequence/interactive.smoke.mjs after building
// the agent, MCP and Swift tests. Only the isolated ROM receives these keys.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runInteraction } from '../../packages/mac50g-agent/dist/src/interaction/run.js'
import { TaskHistory } from '../../packages/mac50g-agent/dist/src/interaction/history.js'
import { withHost } from '../host.mjs'
import { edgeList, inspect, taps, unlocked } from './trial-device.mjs'

function reading(messages) {
  const result = messages.at(-1)
  assert.equal(result.role, 'tool_result')
  const text = typeof result.content === 'string' ? result.content : result.content.find(part => part.type === 'text')?.text
  const data = JSON.parse(text)
  assert.equal(data.error, undefined, JSON.stringify(data.error))
  assert.equal(data.role, 'foreground')
  assert.equal(data.display.softkeys.length, 6)
  assert.ok(data.display.text.includes('1:'))
  return data
}

test('The interactive agent consumes manual RPN operands and follows the live conversion legend on an isolated ROM', async () => {
  await withHost(['seven', 'enter', 'three', 'enter'], async (client, edges) => {
    const initial = await inspect(client)
    assert.deepEqual(initial.stack.levels.map(level => level.value), ['3', '7'])
    const history = new TaskHistory()
    const reviews = []
    const observed = []
    const call = (name, args = {}) => ({ kind: 'tool_calls', calls: [
      { id: 'local-' + observed.length, name, arguments: args },
    ] })
    const provider = {
      name: 'script', model: 'offline-interaction', async listModels() { return [] },
      async complete({ messages, tools }) {
        await unlocked(client)
        const names = tools.map(tool => tool.name)
        assert.ok(!names.includes('press_keys') && !names.includes('hold_key'))
        if (messages.at(-1).role === 'user') {
          assert.ok(names.includes('read_calculator'))
          return call('read_calculator')
        }
        const data = reading(messages)
        observed.push(data)
        const [top] = data.stack.levels
        if (observed.length === 1) {
          assert.deepEqual(data.stack, initial.stack)
          assert.ok(names.includes('operate_calculator'))
          return call('operate_calculator', { purpose: 'Add the two current levels.', steps: [{ cmd: '+' }] })
        }
        assert.equal(data.stack.depth, 1)
        assert.equal(Number(top.value), 10)
        if (observed.length === 2) {
          assert.ok(names.includes('read_calculator'))
          return call('read_calculator')
        }
        if (observed.length === 3) {
          assert.equal(top.type, 'integer')
          // Use the keyboard supplied by this live host, independent of the old command table.
          const enter = data.keyboard.legends.find(key => key.key === 'enter')
          assert.equal(enter.rightShift, '→NUM')
          return call('operate_calculator', {
            purpose: 'Convert the current integer to a real.', steps: [{ cmd: enter.rightShift }],
          })
        }
        assert.equal(observed.length, 4)
        assert.equal(top.type, 'real')
        return { kind: 'final', text: top.value }
      },
    }
    const result = await runInteraction({
      intent: 'Add the two manually entered numbers and convert the sum to a real.',
      language: 'en', provider, openCalculator: async () => client, options: { vision: true },
    }, { history, share: true, review: async request => {
      await unlocked(client)
      assert.equal(request.kind, 'task')
      reviews.push(request)
      return true
    } })
    assert.equal(observed.length, 4, result.answer)
    assert.ok(reviews.length > 0)
    await unlocked(client)
    const final = await inspect(client)
    assert.equal(final.device.sessionID, initial.device.sessionID)
    assert.deepEqual(final.stack, observed.at(-1).stack)
    assert.match(final.frame.display.text, /1:\s*10(?:\.0*)?\s*$/m)
    assert.equal(result.answer, final.stack.levels[0].value)
    assert.deepEqual(final.paper, initial.paper)
    assert.deepEqual(edgeList(edges), taps(['add', 'rightShift', 'enter']))
    await unlocked(client)
  })
})
