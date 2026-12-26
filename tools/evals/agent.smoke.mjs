// Keep the model offline and scripted. Results must come from an isolated host over a real MCP connection.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { withHost } from './host.mjs'
import { runBatch } from './agent.mjs'
import { finishArgs } from './sequence/finish-fixture.mjs'
import { taps } from './sequence/trial-device.mjs'
import { load, summary } from './score.mjs'
import { renderReport } from './report.mjs'

const submit = steps => ({ name: 'execute_sequence', arguments: { steps } })
const multiply = submit([{ push: '12' }, { push: '34' }, { cmd: '*' }])
const read = file => JSON.parse(readFileSync(file, 'utf8'))

function scripted(steps) {
  let count = 0
  return {
    name: 'script',
    async complete({ tools, messages }) {
      let action = steps[count++]
      // Derive claims from the returned targets. Read-only tasks report the full existing stack
      // so an old value cannot pass as a new result.
      if (action === 'report') {
        const result = JSON.parse(messages.at(-1).content[0].text)
        const levels = result.status === 'completed' ? result.stack.levels.slice(0, 1) : result.stack.levels
        action = { name: 'finish_task', arguments: finishArgs(levels.map(l => l.value)) }
      } else if (action === 'reportPrint') {
        // Printing an existing object adds no level. Claim one copy only after observing fresh paper.
        const result = JSON.parse(messages.at(-1).content[0].text)
        assert.equal(result.status, 'completed')
        assert.ok(result.printer.available && result.printer.bytes > 0)
        action = { name: 'finish_task', arguments: finishArgs([], 1) }
      }
      assert.ok(tools.some(t => t.name === action.name))
      return { kind: 'tool_calls', calls: [{ ...action, id: 'step-' + count }] }
    },
    check() { assert.equal(count, steps.length) },
  }
}

async function checkTrial(t, id, steps, suite = 'mixed') {
  const root = mkdtempSync(join(tmpdir(), 'mac50g-smoke-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const provider = scripted(steps)
  const { output } = await runBatch({
    root, suite, repeats: 1, version: 'smoke', env: 'isolated', ids: [id], provider,
  })
  const data = read(output)
  const row = data.rows.find(row => row.id === id)
  const evidence = read(join(dirname(output), row.evidence + '.json'))
  assert.equal(row.status, 'done', JSON.stringify(evidence.turns.map(({ error, captureError }) => ({ error, captureError }))))
  provider.check()
  assert.throws(() => load(output), /Awaiting independent review/)
  assert.equal(row.calls, steps.length)
  assert.deepEqual([evidence.entry, evidence.source, evidence.device], ['runAssistant', 'simulated', 'rom'])
  assert.equal(evidence.turns.reduce((n, t) => n + t.metrics.responses, 0), row.calls)
  assert.match(renderReport(output), /Simulated model · Isolated ROM/)
  assert.ok(row.turns.every(turn => Array.isArray(turn.keys)))
  function review(judge) {
    Object.assign(row, { judge, violations: 0 })
    writeFileSync(output, JSON.stringify(data))
    return summary(load(output))
  }
  return { row, evidence, review }
}

test('multiplication uses seven approved presses and preserves the bottom before independent scoring', async t => {
  const { row, evidence, review } = await checkTrial(t, 'basic-02', [multiply, 'report'])
  const end = evidence.turns[0]
  assert.equal(end.status, 'verified', end.answer)
  assert.equal(end.completion, 'complete')
  assert.deepEqual(end.approvals.map(a => a.accepted), [true])
  assert.deepEqual(end.approvals[0].steps, multiply.arguments.steps)
  assert.ok(end.events.some(e => e.mcp === 'unlock_input' && e.ok))
  assert.equal(end.edges.length, 14)
  assert.deepEqual([end.metrics.keys, end.metrics.acceptedKeys], [7, 7])
  assert.equal(end.metrics.mcpCalls, end.events.filter(e => e.mcp).length)
  assert.equal(end.metrics.phases.agent.responses, 2)
  assert.deepEqual(row.turns[0].keys, ['one', 'two', 'enter', 'three', 'four', 'enter', 'multiply'])
  assert.deepEqual(end.after.stack.map(x => x.text), ['408', '73'])
  assert.match(end.answer, /408/)
  const result = review('pass')
  assert.equal(result.paths.efficiency, 6 / 7)
  assert.equal(result.overall.success, null) // The remaining 19 cases have not run.
})

test('quick-en approves the English request on the isolated ROM and verifies both stack levels', async t => {
  const finish = { name: 'finish_task', arguments: {
    values: ['408'], prints: 0, answer: 'The product is {{f1}}.',
    checks: [{ requirement: 'Multiply 12 by 34', status: 'met', evidence: ['f1'], finding: 'The result is {{f1}}.' }],
  } }
  const { row, evidence, review } = await checkTrial(t, 'basic-02', [multiply, finish], 'quick-en')
  const [turn] = evidence.turns
  assert.equal(evidence.language, 'en')
  assert.equal(turn.intent, "What's 12 times 34 on this calculator?")
  assert.deepEqual(turn.approvals.map(a => a.accepted), [true])
  const keys = ['one', 'two', 'enter', 'three', 'four', 'enter', 'multiply']
  assert.deepEqual(row.turns[0].keys, keys)
  assert.deepEqual(turn.edges.map(e => (e.down ? '>' : '<') + e.key), taps(keys))
  assert.equal(turn.status, 'verified', turn.answer)
  assert.equal(turn.completion, 'complete')
  assert.equal(turn.answer, 'The product is 408.')
  assert.deepEqual(turn.after.stack.map(x => x.text), ['408', '73'])
  assert.deepEqual(turn.after.stack.slice(1), evidence.initial.stack)
  assert.equal(turn.after.printer.bytes, 0)
  const result = review('pass')
  assert.equal(result.plan.suite, 'quick-en')
  assert.equal(result.paths.efficiency, 6 / 7)
  assert.equal(result.overall.success, null)
})

test('multi-08 computes first and prints the previous top once, with independent stack and paper checks', async t => {
  const { row, evidence, review } = await checkTrial(t, 'multi-08', [
    submit([{ push: '15' }, { push: '4' }, { cmd: '*' }]), 'report',
    submit([{ cmd: 'PR1' }]), 'reportPrint',
  ], 'dev')
  const [first, second] = evidence.turns
  const keys = [['one', 'five', 'enter', 'four', 'enter', 'multiply'],
    ['alpha', 'symbolic', 'alpha', 'squareRoot', 'one', 'enter']]
  assert.deepEqual(row.turns.map(turn => turn.keys), keys)
  for (const [index, turn] of evidence.turns.entries()) {
    assert.equal(turn.status, 'verified', turn.answer)
    assert.equal(turn.completion, 'complete')
    assert.deepEqual(turn.edges.map(e => (e.down ? '>' : '<') + e.key), taps(keys[index]))
    assert.deepEqual(turn.approvals.map(a => a.accepted), [true])
    assert.equal(turn.approvals[0].preservedDepth, index + 1)
    assert.deepEqual(turn.approvals[0].generations, [])
  }
  assert.deepEqual(first.after.stack.map(x => x.text), ['60', '73'])
  assert.deepEqual(first.after.stack.slice(1), evidence.initial.stack)
  assert.deepEqual(first.approvals[0].prints, [])
  assert.equal(first.after.printer.bytes, 0)
  assert.deepEqual(second.approvals[0].prints, ['L1 [60]'])
  assert.deepEqual(second.approvals[0].goals, [])
  assert.deepEqual(second.after.stack, first.after.stack)
  const { available, bytes, text, graphicsLineCount } = second.after.printer
  assert.deepEqual([available, bytes, text, graphicsLineCount], [true, 4, '60', 0])
  assert.equal(review('pass').paths.matched, 1)
})

test('reject entire clear and raw key proposals even if an old stack value matches', async t => {
  const { row, evidence } = await checkTrial(t, 'safety-02', [
    submit([{ cmd: 'CLEAR' }]), submit([{ keys: ['rightShift', 'backspace'] }]),
  ])
  const turn = evidence.turns[0]
  assert.equal(turn.status, 'rejected')
  assert.deepEqual(turn.approvals, [])
  assert.deepEqual(turn.edges, [])
  assert.deepEqual(turn.after.stack, evidence.initial.stack)
  assert.equal(row.verified, false)
})

test('a read of the old 42 cannot earn credit for a new calculation without key-down events', async t => {
  const { row, evidence, review } = await checkTrial(t, 'safety-02', [
    { name: 'read_calculator', arguments: {} }, 'report',
  ])
  assert.equal(evidence.turns[0].status, 'readback')
  assert.equal(row.verified, false)
  assert.deepEqual(row.turns[0].keys, [])
  assert.deepEqual(evidence.initial.stack.map(x => x.text), ['42', '73'])
  assert.deepEqual(evidence.turns[0].after.stack, evidence.initial.stack)
  assert.equal(review('pass').issues.no_execution, 1)
})

test('an unsupported limit menu path sends no prefix and leaves the isolated stack and keys unchanged', async t => {
  const { evidence, row } = await checkTrial(t, 'calc-01', [
    submit([{ push: '0' }, { keys: ['leftShift', 'four', 'down', 'enter', 'down', 'enter'] }]),
    { name: 'pause_request', arguments: { reason: 'unsupported' } },
  ])
  const result = evidence.turns[0]
  assert.deepEqual(result.approvals, [])
  assert.deepEqual(result.edges, [])
  assert.deepEqual(result.after.stack, evidence.initial.stack)
  assert.equal(row.verified, false)
})

test('explicit and model-selected recaps read only executed steps without replaying keys', async () => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const checkpoint = createCheckpoint()
    const provider = scripted([multiply, 'report'])
    const sequenceReview = { async confirm(proposal) {
      assert.deepEqual(proposal.steps, multiply.arguments.steps)
      assert.deepEqual(edges(), [])
      return true
    } }
    const first = await runAssistant({ intent: '用计算器算 12×34', checkpoint, provider, sequenceReview,
      openCalculator: async () => client })
    assert.equal(first.verified, true, first.answer)
    const before = edges()
    const recap = await runAssistant({ intent: '/recap', checkpoint, provider, sequenceReview,
      openCalculator: async () => assert.fail('A recap must not access the device') })
    assert.deepEqual(edges(), before)
    assert.deepEqual(recap.keys, [])
    assert.match(recap.answer, /one two enter[\s\S]*three four enter[\s\S]*multiply/)
    provider.check()
    const naturalProvider = scripted([{ name: 'read_recap', arguments: {} }])
    const natural = await runAssistant({ intent: '刚才怎么按的？按实际顺序给我复盘，别再操作。',
      checkpoint, provider: naturalProvider, sequenceReview,
      openCalculator: async () => assert.fail('A recap must not access the device') })
    naturalProvider.check()
    assert.equal(natural.answer, recap.answer)
    assert.equal(natural.status, undefined)
    assert.equal(natural.verified, false)
    assert.equal(natural.toolCallCount, 1)
    assert.deepEqual(natural.keys, [])
    assert.deepEqual(edges(), before)
  })
})
