import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { auditCosinePlot, auditSinePlot } from './s7-plot.mjs'

// Synthetic LCDs keep device recordings, prompts and model credentials out of unit tests.
function lcd(ink) {
  const raw = Buffer.alloc(525 * 320)
  for (let y = 0; y < 320; y++) {
    for (let x = 0; x < 524; x++) raw[y * 525 + 1 + x] = ink(x >> 2, y >> 2) ? 0 : 255
  }
  function chunk(name, bytes) {
    const data = Buffer.concat([Buffer.alloc(4), Buffer.from(name), bytes, Buffer.alloc(4)])
    data.writeUInt32BE(bytes.length)
    let crc = -1
    for (const byte of data.subarray(4, -4)) {
      crc ^= byte
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
    data.writeUInt32BE(~crc >>> 0, data.length - 4)
    return data
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from('0000020c000001400800000000', 'hex')),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}

const axes = (x, y) => x === 65 || y === 40
const sine = lcd((x, y) => axes(x, y) || y === Math.round(40 - 10 * Math.sin((x - 65) / 10)))

function trace(data = sine) {
  const key = 'i-' + createHash('sha256').update(data).digest('hex')
  const frame = { type: 'sandbox_step', role: 'sandbox', runId: 'r', conversation: 'c', task: 1,
    instance: 'i', session: 's', revision: 0, attempt: 1, status: 'ok', stage: 'run' }
  return [
    { ...frame, eventId: 2, receipt: 'a', display: { kind: 'form', text: 'PLOT − FUNCTION\nY1(X)=SIN(X)' } },
    { ...frame, eventId: 3, receipt: 'b', display: { kind: 'graph', text: '' },
      image: { data: { $image: key } }, traceImages: { [key]: data } },
    { ...frame, eventId: 4, receipt: 'c', display: { kind: 'form', text: 'H−View: −6.5 6.5\nV−View:−3.9 4.' } },
    { ...frame, eventId: 5, receipt: 'c', stage: 'finish', status: 'verified' },
  ]
}

test('the observed window projects the sine onto 98 non-axis columns', () => {
  assert.deepEqual(auditSinePlot(trace()), {
    verified: true, reason: 'matched', equationEvent: 2, windowEvent: 4, graphEvent: 3,
    bounds: { xMin: -6.5, xMax: 6.5, yMin: -3.9, yMax: 4 }, checkedColumns: 98, matchedColumns: 98,
  })
})

test('the paired cosine task requires both a cosine equation and the corresponding samples', () => {
  const rows = trace(lcd((x, y) => axes(x, y) || y === Math.round(40 - 10 * Math.cos((x - 65) / 10))))
  assert.equal(auditCosinePlot(rows).reason, 'missingEquation')
  rows[0].display.text = 'Y1(X) = COS(X)'
  assert.equal(auditCosinePlot(rows).verified, true)
  assert.equal(auditSinePlot(rows).reason, 'missingEquation')
  rows[1] = trace()[1]
  assert.equal(auditCosinePlot(rows).reason, 'curveMismatch')
})

test('different bounds and an earlier attachment can confirm the same mathematical curve', () => {
  const rows = trace(lcd((x, y) => y === Math.round(40 - 20 * Math.sin((x - 65) / 16))))
  rows[0].traceImages = rows[1].traceImages
  delete rows[1].traceImages
  rows[2].display.text = 'H-View: -4.0625 4.0625\nV-View: -1.95 2'
  rows[0].display.text = 'Y2(T) = SIN(T)'
  assert.equal(auditSinePlot(rows).verified, true)
})

test('navigation, axes, a different graph and filled pixels cannot establish success', () => {
  for (const ink of [axes, () => false, () => true, (x, y) => y === Math.round(40 - 10 * Math.cos((x - 65) / 10))]) {
    assert.equal(auditSinePlot(trace(lcd(ink))).reason, 'curveMismatch')
  }
  const rows = trace()
  rows[1].display.kind = 'menu'
  assert.equal(auditSinePlot(rows).reason, 'missingGraph')
})

test('a verified claim cannot replace missing, contradictory or discarded evidence', () => {
  for (const field of ['role', 'session', 'task', 'attempt', 'runId', 'revision', 'instance', 'conversation']) {
    const rows = trace()
    rows[1][field] = 'previous'
    assert.equal(auditSinePlot(rows).verified, false, field)
  }
  const rows = trace()
  rows[2].display.text = 'H−View: −6.5 6.5'
  assert.equal(auditSinePlot(rows).reason, 'missingWindow')
  rows[0].display.text = 'Y1(X)=SIN(X)+1'
  assert.equal(auditSinePlot(rows).reason, 'missingEquation')
})

test('missing, replaced and malformed image data require review', () => {
  const rows = trace()
  const key = rows[1].image.data.$image
  rows[1].traceImages[key] = lcd(axes)
  assert.equal(auditSinePlot(rows).reason, 'missingLCD')
  delete rows[1].traceImages
  assert.equal(auditSinePlot(rows).reason, 'missingLCD')
  assert.equal(auditSinePlot(trace('invalid')).reason, 'invalidLCD')
})

test('a separate window probe requires the exact cold inputs and reproduced graph', () => {
  const rows = trace()
  const replay = { graph: sine, window: rows[2].display.text, gestures: [[['soft6']]] }
  rows.splice(2, 1)
  rows[1].confirmed = [['soft6']]
  rows.unshift({ ...rows[0], eventId: 1, stage: 'start', display: { kind: 'prompt' } })
  assert.equal(auditSinePlot(rows).reason, 'missingWindow')
  assert.equal(auditSinePlot(rows, replay).windowSource, 'independentReplay')
  assert.equal(auditSinePlot(rows, replay).verified, true)
  assert.equal(auditSinePlot(rows, { ...replay, graph: lcd(axes) }).reason, 'replayMismatch')
  assert.equal(auditSinePlot(rows, { ...replay, gestures: [] }).reason, 'replayMismatch')
  rows[0].attempt = 2
  assert.equal(auditSinePlot(rows, replay).reason, 'replayMismatch')
})

test('only a new cold restart can discard the ready fixture before a replay', () => {
  const rows = trace()
  const probe = { graph: sine, window: rows[2].display.text, gestures: [[['soft6']]] }
  rows.splice(2, 1)
  rows[1].confirmed = [['soft6']]
  rows.unshift({ ...rows[0], eventId: 1, stage: 'start', display: { kind: 'mainStack' } })
  const setup = [[['mode']]]
  assert.equal(auditSinePlot(rows, probe, setup).verified, false)
  assert.equal(auditSinePlot(rows, { ...probe, gestures: [...setup, ...probe.gestures] }, setup).verified, true)
  rows.splice(1, 0, { ...rows[0], stage: 'restart', display: { kind: 'prompt' } })
  rows[0].session = 'old'
  assert.equal(auditSinePlot(rows, probe, setup).verified, true)
  rows[1].stage = 'restore'
  assert.equal(auditSinePlot(rows, probe, setup).verified, false)
})
