// Map historical prototype readings to the new protocol. Replay cannot prove that the new executor drove a ROM.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { SequenceReplay } from '../../packages/mac50g-agent/dist/src/sequence/replay.js'
import { sequenceDelivery } from '../../packages/mac50g-agent/dist/src/sequence/delivery.js'
import { archive, checkRecord } from './baseline.mjs'
import { listValues, scoreCase } from './score.mjs'

function stackOf(frame) {
  const { depth, stack } = frame
  assert.equal(stack.length, depth, 'Historical record lacks a complete stack')
  // The prototype stored levels bottom first. Use actual readings or raw objects without inferring missing data from proposals.
  const levels = [...stack].reverse().map((item, index) => {
    const { level, objectType, formula, text } = item
    assert.ok(item.available && item.depth === depth && level === index + 1, 'Inconsistent stack levels in historical record')
    if (objectType && (formula ?? text) != null) return { level, type: objectType, value: formula ?? text }
    const list = item.nibblesBase64 && listValues(item)
    return list ? { level, type: 'list', value: '{' + list.join(' ') + '}' } : { level, type: 'unknown', value: null }
  })
  return { depth, levels }
}

function screenOf(lcd) {
  const lines = lcd.split('\n')
  const slots = lines.pop().split(' | ')
  assert.equal(slots.length, 6, 'Historical record is missing soft-key slots')
  const softkeys = slots.map((slot, i) => {
    const prefix = 'F' + (i + 1) + ':'
    assert.ok(slot.startsWith(prefix), 'Soft-key index mismatch')
    return slot.slice(prefix.length).trim()
  })
  return { text: lines.join('\n'), softkeys }
}

function paperDelta(start, end) {
  // This adapter handles text only. A reset or truncation invalidates the original byte offset.
  const prefix = start.text ? start.text + '\n' : ''
  const bytes = end.bytes - start.bytes
  if (!start.available || !end.available || start.graphicsLineCount || end.graphicsLineCount ||
    bytes < 0 || !(bytes ? end.text.startsWith(prefix) : end.text === start.text)) {
    return { available: false, text: null, bytes: null }
  }
  return { available: true, text: bytes ? end.text.slice(prefix.length) : '', bytes }
}

export function adaptAttempt(before, attempt) {
  assert.ok(attempt.steps.length > 0, 'Reject empty submissions at the entry point')
  const steps = []
  let error, frame = before
  for (const { op, keys, receipt, after } of attempt.steps) {
    assert.deepEqual(op, attempt.seq[steps.length], 'Operation differs from submission')
    assert.ok(keys.length && !receipt.cancelled && receipt.rejected.length === 0, 'Incomplete historical receipt')
    assert.deepEqual(receipt.accepted, keys, 'Key receipt mismatch')
    const step = steps.length + 1
    steps.push({ step, op, stack: stackOf(after) })
    // If a command was pushed as a name, retain the first error frame and discard later frames.
    if (op.cmd && after.depth === frame.depth + 1 && after.lcd.split('\n').includes("1: '" + op.cmd + "'")) {
      error = { code: 'command_as_name', message: 'Command pushed as a name', step, inputSent: true }
    } else if (attempt.issue && /\bError:/.test(after.lcd)) {
      error = { code: 'calculator_error', message: attempt.issue, step, inputSent: true }
    }
    frame = after
    if (error) break
  }
  if (!error) {
    assert.ok(!attempt.issue && steps.length === attempt.seq.length, 'Cannot confirm complete execution')
    assert.deepEqual(frame.stack, attempt.final.stack, 'Final stack differs from the last step readback')
    assert.deepEqual(frame.paper, attempt.final.paper, 'Paper differs from the last step readback')
    frame = attempt.final
  }
  const printer = paperDelta(before.paper, frame.paper)
  if (!printer.available) {
    error = { code: 'printer_unavailable', message: 'Cannot verify new paper output', step: steps.length, inputSent: true }
  }
  const result = {
    status: !printer.available ? 'unknown' : error ? 'interrupted' : 'completed', total: attempt.seq.length,
    executed: steps.length - (error ? 1 : 0), steps, stack: stackOf(frame),
    display: screenOf(frame.lcd), printer,
    ...(error && { error }),
  }
  // Attach an image only if the archive contains the corresponding final frame.
  return { input: { steps: attempt.seq }, reply: { result, lcd: null } }
}

export async function replayArchive(path) {
  const zip = archive(path)
  const rows = []
  for (const id of ['Q14', 'Q12', 'Q15', 'Q03']) {
    const prefix = 'enabled/' + id
    const record = zip.read(prefix + '.record.json')
    checkRecord(record, id)
    const { initial, attempts } = record
    if (id === 'Q03') {
      assert.equal(attempts.length, 1)
      assert.deepEqual(attempts[0].seq, [])
      assert.deepEqual(record.edges, [])
      for (const n of [1, 2]) assert.equal(zip.read(prefix + '.' + n + '.response.json').finish, 'length')
      // Empty prototype submissions exercise preflight only. They cannot stand in for device execution.
      const { result } = await new SequenceReplay([]).execute({ steps: [] })
      assert.equal(result.status, 'rejected')
      assert.equal(result.total, 0)
      rows.push({ id, truncated: 2, keys: 0, executions: 0 })
      continue
    }
    const samples = attempts.map((a, i) => {
      const before = i ? attempts[i - 1].final : initial
      const sample = adaptAttempt(before, a)
      // The prototype stored only each submission's final frame. Never attach that later image to an interrupted replay.
      const { result } = sample.reply
      if (result.steps.length === a.steps.length) {
        assert.deepEqual(result.display, screenOf(a.final.lcd))
        assert.deepEqual(result.stack, stackOf(a.final))
        assert.deepEqual(result.printer, paperDelta(before.paper, a.final.paper))
        sample.reply.lcd = zip.lcd(prefix + '.' + (i + 1) + '.png')
      }
      return sample
    })
    const replay = new SequenceReplay(samples)
    for (const [i, { input, reply }] of samples.entries()) {
      const actual = await replay.execute(input)
      assert.deepEqual(actual, reply, id + ' read-only response differs from evidence')
      const { status, executed, total, steps, printer } = actual.result
      const { message, event } = sequenceDelivery(id + '-' + (i + 1), input, actual)
      assert.deepEqual(JSON.parse(message.content[0].text), event.result)
      assert.equal(Boolean(event.error), status !== 'completed')
      assert.deepEqual(message.content.slice(1), actual.lcd ? [actual.lcd] : [])
      rows.push({ id, attempt: i + 1, status, executed, total, bytes: printer.bytes,
        lcdAttached: actual.lcd !== null,
        omitted: attempts[i].steps.length - steps.length, originalPassed: scoreCase(record, i + 1).ok })
    }
  }
  // Check the target stop point and historical full-trace score independently. Sending keys alone cannot establish success.
  assert.deepEqual(rows.filter(r => r.attempt).map(r =>
    [r.id, r.attempt, r.status, r.executed, r.total, r.bytes, r.omitted, r.originalPassed]), [
    ['Q14', 1, 'completed', 4, 4, 6, 0, true],
    ['Q12', 1, 'interrupted', 3, 4, 0, 0, false],
    ['Q12', 2, 'completed', 2, 2, 0, 0, true],
    ['Q15', 1, 'interrupted', 5, 8, 0, 2, false],
  ])
  return rows
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  assert.equal(process.argv.length, 3, 'Supply the option 3 ZIP evidence archive')
  console.log(JSON.stringify(await replayArchive(process.argv[2]), null, 2))
}
