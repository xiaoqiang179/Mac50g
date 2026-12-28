import assert from 'node:assert/strict'
import test from 'node:test'
import { runForeground } from './s7-foreground.mjs'

// The regular test suite does not require a ROM, local manual or a prebuilt Swift host.
const romTest = process.env.MAC50G_S7_FOREGROUND_TEST === '1' ? test : test.skip
const options = { vision: true, timeoutMs: 60_000, maxIterations: 3 }
const call = (id, name, args) => ({ kind: 'tool_calls', calls: [{ id, name, arguments: args }] })

romTest('reject clearing before approval, then match real matrix, paper, LCD and stack to the foreground receipt', async () => {
  let turns = 0
  const provider = { name: 'script', async complete({ messages, tools }) {
    assert(!tools.some(tool => /sandbox|search_manual/.test(tool.name)))
    if (++turns === 1) return call('bad', 'execute_sequence', { steps: [{ cmd: 'CLEAR' }] })
    const parts = messages.at(-1).content
    const receipt = JSON.parse(parts[0].text)
    if (turns === 2) {
      assert.equal(receipt.status, 'rejected')
      return call('calculate', 'execute_sequence', { steps: [{ push: '6' }, { push: '5' }, { cmd: '+' }, { cmd: 'PR1' }] })
    }
    assert.equal(receipt.status, 'completed')
    assert.equal(parts[1].mediaType, 'image/png')
    assert.ok(!tools.some(t => t.name === 'finish_task'))
    return { kind: 'final', text: 'The calculator printed 11 once.' }
  } }
  const output = await runForeground({ intent: 'Add six and five and print the sum.', language: 'en', provider, options })
  const { result, audit } = JSON.parse(JSON.stringify(output))
  assert.equal(result.answerDelivered, true)
  assert.equal(result.answer, 'The calculator printed 11 once.')
  assert.equal(result.verified, true)
  assert.deepEqual(result.values, ['11'])
  assert.equal(result.prints, 1)
  assert.equal(turns, 3)
  assert.equal(audit.approvals.length, 1)
  assert.equal(audit.approvals[0].accepted, true)
  assert.equal(audit.before.stack.depth, 0)
  assert.equal(audit.before.printer.bytes, 0)
  assert.equal(audit.after.stack.levels[0].value, '11')
  assert.match(audit.after.display.text, /1:\s*11/)
  assert.equal(audit.after.image.mediaType, 'image/png')
  assert.equal(audit.after.printer.text, '11')
  assert.equal(audit.after.printer.bytes, 4)
  assert.equal(audit.keyCount, result.keys.length)
  assert.equal(audit.edgeCount, result.keys.length * 2)
  assert(audit.receiptMatches && audit.approvedPrefix && audit.samePaper)
  assert.doesNotMatch(JSON.stringify(audit), /paperID|sessionID|nibblesBase64|rawBase64|token/)
})

romTest('a new isolated device starts empty and preserves evidence when the planner fails after input', async () => {
  const failure = new Error('Synthetic interruption')
  const provider = { name: 'script', async complete({ messages }) {
    if (messages.length === 1) return call('enter', 'execute_sequence', { steps: [{ push: '8' }] })
    throw failure
  } }
  await assert.rejects(runForeground({ intent: 'Enter eight.', language: 'en', provider, options }), error => {
    assert.equal(error, failure)
    assert.equal(error.audit.before.stack.depth, 0)
    assert.equal(error.audit.before.printer.bytes, 0)
    assert.equal(error.audit.after.stack.levels[0].value, '8')
    assert.equal(error.audit.keyCount, 2)
    assert.equal(error.audit.edgeCount, 4)
    assert.equal(error.audit.receiptMatches, false)
    return true
  })
})
