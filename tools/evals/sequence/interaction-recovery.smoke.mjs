// Run with the built agent, MCP and isolated Swift host. No provider credentials are used.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TaskHistory } from '../../packages/mac50g-agent/dist/src/interaction/history.js'
import { runInteraction } from '../../packages/mac50g-agent/dist/src/interaction/run.js'
import { matrixEntryRows, matrixRows } from '../../packages/mac50g-agent/dist/src/matrix.js'
import { decodeStackObject } from '../../packages/shared/dist/src/index.js'
import { withHost } from '../host.mjs'
import { matrix, rank } from './rom-assertions.mjs'
import { edgeList, inspect, taps, turnOff, unlocked } from './trial-device.mjs'

const read = () => ({ name: 'read_calculator', args: {} })
const operate = (purpose, ...steps) => ({ name: 'operate_calculator', args: { purpose, steps } })
const answer = data => ({ kind: 'final', text: data.stack.levels[0].value })
const matrixKeys = text => matrixEntryRows(matrixRows(text)).flat()

// Script only the model's decisions. Use actual receipts for the next proposal and final answer.
async function turn(client, history, intent, decisions) {
  const approvals = []
  const effects = []
  const log = { trace: true, write(type, event) {
    if (type === 'agent_decision' && event.stage === 'effect_review') effects.push(...event.effects)
  } }
  let index = 0
  const provider = {
    name: 'script', model: 'offline-recovery', async listModels() { return [] },
    async complete({ messages, tools }) {
      await unlocked(client)
      const last = messages.at(-1)
      assert.equal(last.role, index ? 'tool_result' : 'user')
      assert.ok(index < decisions.length, 'Unexpected model retry')
      const data = index ? JSON.parse(last.content) : undefined
      if (data) assert.equal(data.error, undefined, JSON.stringify([data.error, data.issue, data.kind]))
      const next = await decisions[index++](data)
      if (next.kind === 'final') return next
      assert.ok(tools.some(tool => tool.name === next.name), next.name + ' was withdrawn')
      return { kind: 'tool_calls', calls: [{ id: 'call-' + index, name: next.name, arguments: next.args }] }
    },
  }
  const result = await runInteraction({
    provider, intent, log, language: 'en', options: { vision: false }, openCalculator: async () => client,
  }, {
    history, share: true,
    async review(prompt) {
      await unlocked(client)
      assert.equal(prompt.kind, 'task')
      assert.equal(prompt.intent, intent)
      const state = await client.callTool('get_status', {})
      approvals.push({ highImpact: prompt.highImpact, shutdown: state.shutdown })
      return true
    },
  })
  assert.equal(result.status, 'verified', result.answer)
  assert.equal(result.answerDelivered, true)
  assert.equal(index, decisions.length)
  await history.commit(intent, result.answer, provider.name, '')
  await unlocked(client)
  return { result, approvals, effects }
}

function checkStack(data, prior, ...prefix) {
  assert.equal(data.main, true, data.kind)
  assert.equal(data.display.softkeys.length, 6)
  assert.deepEqual(data.stack.levels.map(level => level.value), [...prefix, ...prior.stack.levels.map(level => level.value)])
}

async function checkDevice(client, before, top) {
  const after = await inspect(client)
  assert.equal(after.device.sessionID, before.device.sessionID)
  assert.deepEqual(after.identities.slice(1), before.identities)
  assert.equal(after.stack.levels[0].value, top)
  assert.ok(after.frame.display.text.split('\n').includes('1: ' + top), after.frame.display.text)
  assert.deepEqual(after.paper, before.paper)
  return after
}

test('Keep a partly visible matrix through ordinary arithmetic, a power cycle and a rank calculation', async t => {
  // The same bracket occupies three, two, one and two lines as the operands move up and down.
  const seed = '[[4] [1] [2] [7]]'
  const setup = [...matrixKeys(seed), 'one', 'enter', 'two', 'enter', 'three', 'enter', 'four', 'enter']
  await withHost(setup, async (client, edges) => {
    const history = new TaskHistory()
    const initial = await inspect(client)
    assert.deepEqual(initial.stack.levels.map(level => level.value), ['4', '3', '2', '1', seed])
    const product = await turn(client, history, 'Calculate 12 × 34', [
      read,
      data => {
        checkStack(data, initial)
        return operate('Enter the first factor.', { push: '12' })
      },
      data => {
        checkStack(data, initial, '12')
        return read()
      },
      data => {
        // A stable reread must keep the grant while the bracket still spans two rows.
        checkStack(data, initial, '12')
        assert.equal(data.changed, false)
        return operate('Enter the second factor and multiply.', { push: '34' }, { keys: [{ key: 'multiply', ms: 80 }] })
      },
      data => {
        checkStack(data.receipts[0], initial, '34', '12')
        checkStack(data, initial, '408')
        return answer(data)
      },
    ])
    assert.equal(product.result.answer, '408')
    const factors = ['one', 'two', 'enter', 'three', 'four', 'enter', 'multiply']
    assert.deepEqual(product.result.keys, factors)
    const previous = await checkDevice(client, initial, '408')
    assert.deepEqual(edgeList(edges), taps(factors))
    assert.deepEqual(product.approvals, [{ highImpact: false, shutdown: false }])
    assert.ok(product.effects.includes('measured'))
    t.diagnostic('One task approval. Measured the multiplication, verified 408 and preserved the five prior levels.')

    await turnOff(client, previous.stack.depth)
    const offset = edges().length
    const contacts = () => edgeList(edges).slice(offset)
    const literal = '[[1 0 1 0] [0 1 0 1] [1 1 1 1] [0 0 1 2]]'
    const enter = () => operate('Enter the square matrix.', { push: literal })
    let expectedRank, rankKeys
    const task = await turn(client, history, '你手动输入一个矩阵，方阵，然后 4 维，并计算其秩', [
      read,
      data => {
        assert.equal(data.shutdown, true)
        assert.deepEqual(contacts(), [])
        return enter()
      },
      data => {
        assert.equal(data.wake, 'confirmed')
        assert.equal(data.changed, false)
        assert.equal(data.taskInputSent, false)
        assert.equal(data.remaining, 1)
        assert.deepEqual(contacts(), taps(['on']))
        return read()
      },
      data => {
        checkStack(data, previous)
        assert.deepEqual(contacts(), taps(['on']))
        const { legends } = data.keyboard
        rankKeys = [...'RANK'].flatMap(letter => ['alpha', legends.find(cap => cap.alpha === letter).key])
        return enter()
      },
      async data => {
        checkStack(data, previous, literal)
        const sample = await client.callTool('read_stack_snapshot', {})
        const top = decodeStackObject(sample.levels[0].nibblesBase64)
        assert.equal(top.type, 'matrix')
        assert.deepEqual(matrix(top.value), matrix(literal))
        // Eliminate independently using the actual entered elements. The ROM receives only RANK.
        expectedRank = String(rank(matrix(top.value).map(row => row.map(BigInt))))
        return operate('Compute the rank of level one.', { cmd: 'RANK' })
      },
      data => {
        checkStack(data, previous, expectedRank)
        return answer(data)
      },
    ])
    assert.deepEqual(task.approvals.filter(review => review.shutdown), [{ highImpact: true, shutdown: true }])
    const expectedKeys = ['on', ...matrixKeys(literal), ...rankKeys, 'enter']
    assert.deepEqual(task.result.keys, expectedKeys)
    assert.equal(task.result.answer, expectedRank)
    await checkDevice(client, previous, expectedRank)
    assert.deepEqual(contacts(), taps(expectedKeys))
    t.diagnostic('One ON gesture. Verified the matrix, rank ' + expectedRank + ' and unchanged foreground paper.')
  })
})
