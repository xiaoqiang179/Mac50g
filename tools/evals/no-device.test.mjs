import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { emptyHandbook } from '../packages/mac50g-agent/dist/src/handbook-content.js'
import { runBatch } from './agent.mjs'
import { load } from './score.mjs'
import { renderReport } from './report.mjs'

const disabled = { deviceAccess: 'disabled' }
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const unused = async () => assert.fail('Unexpected call while device access is disabled')

function checkBlocked(result) {
  assert.equal(result.deviceBlocked, true)
  assert.equal(result.verified, false)
  assert.equal(result.readBack, false)
  assert.deepEqual(result.keys, [])
}

const tool = (name, args) => ({ kind: 'tool_calls', calls: [{ id: name, name, arguments: args }] })
const calculate = () => tool('execute_sequence', { steps: [{ push: '169' }, { cmd: '√' }] })

test('allow retrieval, planning and clarification without opening a client for execution, clearing or resumption', async t => {
  const intent = '用计算器求 169 的正平方根。'
  const phases = []
  const openCalculator = t.mock.fn(unused)
  const params = {
    options: disabled, checkpoint: createCheckpoint(), openCalculator, confirmClear: unused,
    sequenceReview: { confirm: unused },
    lookupHandbook: async query => {
      assert.equal(query, 'square root')
      phases.push('handbook')
      return emptyHandbook(['db_missing'])
    },
    provider: { name: 'script', async complete({ tools, messages }) {
      assert.ok(tools.some(t => t.name === 'execute_sequence'))
      if (!phases.length) {
        assert.equal(messages[0].content, intent)
        assert.ok(tools.some(t => t.name === 'search_manual'))
        phases.push('search_manual')
        return tool('search_manual', { query: 'square root' })
      }
      assert.equal(messages.at(-1).name, 'search_manual')
      assert.match(JSON.stringify(messages.at(-1).content), /db_missing/)
      phases.push('execute_sequence')
      return calculate()
    } },
  }
  checkBlocked(await runAssistant({ ...params, intent }))
  assert.deepEqual(phases, ['search_manual', 'handbook', 'execute_sequence'])
  checkBlocked(await runAssistant({ ...params, intent: '清空栈' }))
  const resumed = await runAssistant({ ...params, intent: '/resume' })
  assert.equal(resumed.status, 'rejected')
  assert.deepEqual(resumed.keys, [])
  const answer = await runAssistant({ ...params, intent: '求有向面积', provider: {
    name: 'script', complete: async () => tool('ask_user', { question: '被积函数是什么？' }),
  } })
  assert.equal(answer.answer, '被积函数是什么？')
  assert.equal(answer.status, 'awaiting_confirmation')
  assert.equal(answer.deviceBlocked, undefined)
  assert.equal(openCalculator.mock.callCount(), 0)
})

test('read-only requests with disabled devices never connect, list tools or send keys', async t => {
  const openCalculator = t.mock.fn(unused)
  checkBlocked(await runAssistant({
    intent: '请读栈顶', options: disabled, openCalculator, sequenceReview: { confirm: unused },
    provider: { name: 'script', complete: async () => tool('read_calculator', {}) },
  }))
  assert.equal(openCalculator.mock.callCount(), 0)
})

test('skip setup when the device is disabled and reject planning results in the ROM scorer', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mac50g-planning-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const host = t.mock.fn(unused)
  const complete = t.mock.fn(async () => calculate())
  const { output, failed } = await runBatch({
    suite: 'quick', version: 'unit', repeats: 1, env: 'offline', ids: ['basic-01'],
    root, host, provider: { name: 'script', complete }, agentOptions: disabled,
  })
  assert.equal(failed, 0)
  assert.equal(host.mock.callCount(), 0)
  assert.equal(complete.mock.callCount(), 1)
  assert.equal(basename(output), 'planning.json')
  assert.equal(read(join(dirname(output), 'run.json')).deviceAccess, 'disabled')
  const [row] = read(output).planning
  const evidence = read(join(dirname(output), row.evidence + '.json'))
  assert.equal(evidence.initial, null)
  assert.equal(evidence.turns[0].deviceBlocked, true)
  assert.equal(row.verified, false)
  assert.deepEqual(row.turns[0].keys, [])
  assert.throws(() => load(output), /Record count mismatch/)
  const html = renderReport(output)
  for (const text of ['Simulated model · Device disabled', 'Overall success rate · Unscored', 'Device access blocked', 'MCP calls 0',
    'Responses 1', 'Actual keypresses 0']) assert.ok(html.includes(text), text)
})
