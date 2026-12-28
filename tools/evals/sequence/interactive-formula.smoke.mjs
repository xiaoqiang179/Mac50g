// Run after building the Swift evaluation host, MCP and agent. All model decisions are offline fixtures.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { TaskHistory } from '../../packages/mac50g-agent/dist/src/interaction/history.js'
import { runInteraction } from '../../packages/mac50g-agent/dist/src/interaction/run.js'
import { withHost } from '../host.mjs'
import { edgeList, inspect, taps, unlocked } from './trial-device.mjs'

const [root, formula] = JSON.parse(readFileSync(new URL('interaction-baseline.json', import.meta.url)))
const rpn = '123.45 X² 67.89 X² + √ 9876.543 3. 1/X ^ + 2026. LN 365. LOG + / 1. 3.75 100. / + 12 ^ * 8 RND'
  .split(' ').map(token => /^\d+\.?\d*$/.test(token) ? { push: token } : { cmd: token })
const quoted = [formula.foreground[0].steps[0], { cmd: '→NUM' }, { push: '8' }, { cmd: 'RND' }]
// Independent comparison only. No reference result or computed intermediate enters the agent.
const rounded = ((Math.hypot(123.45, 67.89) + Math.cbrt(9876.543)) /
  (Math.log(2026) + Math.log10(365)) * (1 + 3.75 / 100) ** 12).toFixed(8)

for (const [label, intent, steps, expected] of [
  ['square root', root.intent, root.foreground[0].steps, '13'],
  ['long RPN calculation', formula.intent, rpn, rounded],
  ['quoted radical and numeric conversion', formula.intent, quoted, rounded],
]) {
  test('Interactive foreground ROM verifies ' + label + ' and preserves unrelated levels and paper', async () => {
    await withHost(['seven', 'three', 'enter'], async (client, edges) => {
      const initial = await inspect(client)
      assert.equal(initial.stack.levels[0].value, '73')
      const receipts = []
      let serial = 0
      const call = (name, args = {}) => ({ kind: 'tool_calls', calls: [{ id: 'trial-' + ++serial, name, arguments: args }] })
      const provider = {
        name: 'script', model: 'offline-interaction', async listModels() { return [] },
        async complete({ messages, tools }) {
          await unlocked(client)
          const last = messages.at(-1)
          if (last.role === 'user') return call('read_calculator')
          assert.equal(last.role, 'tool_result')
          const body = JSON.parse(typeof last.content === 'string' ? last.content : last.content[0].text)
          assert.equal(body.error, undefined, JSON.stringify({ error: body.error, step: body.step, display: body.display }))
          assert.equal(body.role, 'foreground')
          if (body.receipts) {
            assert.ok(body.receipts.length > 0)
            receipts.push(...body.receipts)
            assert.equal(steps.length - receipts.length, body.remaining)
          } else {
            assert.equal(last.name, 'read_calculator')
            assert.equal(body.keyboard.legends.length, 51)
          }
          if (receipts.length === steps.length) return { kind: 'final', text: body.stack.levels[0].value }
          assert.ok(tools.some(t => t.name === 'operate_calculator'))
          return call('operate_calculator', { purpose: label, steps: steps.slice(receipts.length) })
        },
      }
      const result = await runInteraction({
        intent, language: 'en', provider, openCalculator: async () => client, options: { vision: true },
      }, { history: new TaskHistory(), share: true, review: async request => {
        await unlocked(client)
        assert.equal(request.kind, 'task')
        return true
      } })
      assert.equal(result.status, 'verified', result.answer)
      assert.equal(receipts.length, steps.length)
      const final = await inspect(client)
      assert.equal(final.device.sessionID, initial.device.sessionID)
      assert.deepEqual(final.identities.slice(1), initial.identities)
      assert.equal(final.stack.levels[0].value, expected)
      assert.equal(result.answer, expected)
      assert.ok(final.frame.display.text.includes('1: ' + expected), final.frame.display.text)
      if (steps !== root.foreground[0].steps) {
        // The last two operations submit the requested precision and round exactly once.
        assert.ok(receipts.at(-3).stack.levels[0].value.split('.')[1].length > 8)
      }
      assert.deepEqual(final.paper, initial.paper)
      assert.deepEqual(edgeList(edges), taps(result.keys))
      await unlocked(client)
    })
  })
}
