import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SequenceReplay } from '../../packages/mac50g-agent/dist/src/sequence/replay.js'
import { adaptAttempt } from './replay.mjs'

test('the architecture guide supplies a complete Q14 request and result without a local archive', async () => {
  const doc = readFileSync(new URL('../../../docs/AI_AGENT_ARCHITECTURE.md', import.meta.url), 'utf8')
  // Keep both example boundaries in sync with the canonical protocol headings.
  const examples = doc.slice(doc.indexOf('## Input protocol'), doc.indexOf('### Progress and failures'))
  const [input, result] = [...examples.matchAll(/```json\n([\s\S]*?)\n```/g)].map(m => JSON.parse(m[1]))
  const replay = new SequenceReplay([{ input, reply: { result, lcd: null } }])
  const response = await replay.execute(input)
  assert.deepEqual(response.result, result)
  assert.equal(result.executed, 4)
  assert.deepEqual(result.steps[0].stack.levels[0], { level: 1, type: 'list', value: '{5 5}' })
  assert.deepEqual(result.printer, { available: true, text: '6421', bytes: 6 })
})

// Synthetic readings need no local ZIP, device, or model. Blank soft keys must retain their slots.
function frame(values, text = '', bytes = 0) {
  const depth = values.length
  return {
    depth,
    stack: values.map((v, i) => ({ level: depth - i, depth, available: true,
      ...(v === null ? {} : { objectType: 'integer', text: v }) })),
    lcd: 'RAD\n1: ' + values.at(-1) + '\nF1: A | F2:  | F3: C | F4:  | F5:  | F6: F',
    paper: { available: true, text, bytes, graphicsLineCount: 0 },
  }
}

function attempt(...pairs) {
  const steps = pairs.map(([op, after]) => ({
    op, after, keys: ['enter'], receipt: { accepted: ['enter'], cancelled: false, rejected: [] },
  }))
  return { steps, seq: steps.map(s => s.op), final: steps.at(-1)?.after }
}

test('reverse historical stack levels, preserve blank slots and new paper output, and reject input as list readback', async () => {
  const before = frame(['9'], 'old', 5)
  const sample = adaptAttempt(before, attempt(
    [{ push: '{3 4}' }, frame(['9', null], 'old', 5)],
    [{ cmd: 'PR1' }, frame(['9', null], 'old\n{3 4}', 12)],
  ))
  const { result, lcd } = await new SequenceReplay([sample]).execute(sample.input)
  assert.equal(lcd, null)
  assert.deepEqual(result.stack.levels, [
    { level: 1, type: 'unknown', value: null }, { level: 2, type: 'integer', value: '9' },
  ])
  assert.deepEqual(result.display.softkeys, ['A', '', 'C', '', '', 'F'])
  assert.deepEqual(result.printer, { available: true, text: '{3 4}', bytes: 7 })
})

test('stop when a command becomes a name and exclude later prints and the historical final frame', async () => {
  const before = frame(['9'])
  const stop = frame(['9', null])
  stop.lcd = stop.lcd.replace('1: null', "1: 'PRNT'")
  const sample = adaptAttempt(before, attempt(
    [{ cmd: 'PRNT' }, stop], [{ cmd: 'PR1' }, frame(['9', null], 'other', 7)],
  ))
  const { result } = await new SequenceReplay([sample]).execute(sample.input)
  assert.equal(result.status, 'interrupted')
  assert.deepEqual([result.executed, result.total, result.steps.length, result.error.step], [0, 2, 1, 1])
  assert.equal(result.printer.bytes, 0)
  assert.equal(result.display.text, "RAD\n1: 'PRNT'")
})

test('mark a paper reset as unknown and reject incomplete stacks or key receipts', async () => {
  const before = frame(['9'], 'old', 5)
  const raw = attempt([{ cmd: 'PR1' }, frame(['9'], 'new', 5)])
  const sample = adaptAttempt(before, raw)
  const { result } = await new SequenceReplay([sample]).execute(sample.input)
  assert.equal(result.status, 'unknown')
  assert.deepEqual(result.printer, { available: false, text: null, bytes: null })
  raw.steps[0].after.stack.pop()
  assert.throws(() => adaptAttempt(before, raw), /lacks a complete stack/)
  raw.steps[0].receipt.accepted = []
  assert.throws(() => adaptAttempt(before, raw), /Key receipt mismatch/)
})
