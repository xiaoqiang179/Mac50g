// Offline evidence only. The model never receives the expected equation, window or samples.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { inflateSync } from 'node:zlib'

function paeth(a, b, c) {
  const p = a + b - c
  const da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c)
  return da <= db && da <= dc ? a : db <= dc ? b : c
}

// Only the sandbox renderer's 4×, non-interlaced, eight-bit grayscale PNG is supported.
// Bound both compressed and inflated sizes before inspecting a trace attachment.
function readLCD(data) {
  if (typeof data !== 'string' || data.length > 128 * 1024) return
  const png = Buffer.from(data, 'base64')
  if (png.subarray(0, 29).toString('hex') !== '89504e470d0a1a0a0000000d494844520000020c000001400800000000' ||
      png.subarray(-12).toString('hex') !== '0000000049454e44ae426082') return
  const parts = []
  for (let p = 33; p < png.length - 12;) {
    const end = p + 8 + png.readUInt32BE(p)
    if (end + 4 > png.length - 12) return
    if (png.toString('ascii', p + 4, p + 8) === 'IDAT') parts.push(png.subarray(p + 8, end))
    p = end + 4
  }
  const stride = 1 + 524
  const raw = inflateSync(Buffer.concat(parts), { maxOutputLength: stride * 320 })
  if (raw.length !== stride * 320) return
  const lcd = new Uint8Array(131 * 80)
  for (let y = 0; y < 320; y++) {
    const filter = raw[y * stride]
    if (filter > 4) return
    for (let x = 0; x < 524; x++) {
      const i = y * stride + x + 1
      const left = x ? raw[i - 1] : 0
      const up = y ? raw[i - stride] : 0
      const corner = x && y ? raw[i - stride - 1] : 0
      raw[i] += filter === 4 ? paeth(left, up, corner) : filter === 3 ? (left + up) >> 1
        : filter === 2 ? up : filter === 1 ? left : 0
      if (raw[i] !== 0 && raw[i] !== 255 || x % 4 && raw[i] !== left || y % 4 && raw[i] !== up) return
      lcd[(y >> 2) * 131 + (x >> 2)] = +(raw[i] === 0)
    }
  }
  return lcd
}

function windowBounds(text) {
  const number = '([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:E[+-]?\\d+)?)'
  function pair(axis) {
    const match = new RegExp('^ *' + axis + '-View: *' + number + ' +' + number + ' *$', 'im')
      .exec(text.replaceAll('−', '-'))
    return match?.slice(1).map(Number) ?? []
  }
  const [xMin, xMax] = pair('H'), [yMin, yMax] = pair('V')
  if (xMin < xMax && yMin < yMax && Number.isFinite(xMax - xMin) && Number.isFinite(yMax - yMin)) {
    return { xMin, xMax, yMin, yMax }
  }
}

function inspectCurve(lcd, result, evaluate) {
  const { xMin, xMax, yMin, yMax } = result.bounds
  // The endpoints map to pixels 0…130 and 79…0. Exclude axes, tick marks and soft keys.
  const originX = -xMin * 130 / (xMax - xMin)
  const row = value => (yMax - value) * 79 / (yMax - yMin)
  const originY = row(0)
  let above = 0, below = 0, extra = 0
  for (let x = 0; x < 131; x++) {
    if (Math.abs(x - originX) < 2) continue
    const y = Math.round(row(evaluate(xMin + (xMax - xMin) * (x / 130))))
    if (y < 1 || y > 70 || Math.abs(y - originY) < 4) continue
    result.checkedColumns++
    if (y < originY) above++
    else below++
    if ([-1, 0, 1].some(dy => lcd[(y + dy) * 131 + x])) result.matchedColumns++
    // An overlaid plot or a filled rectangle must not pass by covering the expected samples.
    for (let j = 0; j < 72; j++) {
      if (Math.abs(j - originY) >= 3 && Math.abs(j - y) > 2 && lcd[j * 131 + x]) extra++
    }
  }
  if (Math.min(above, below) < 12) return 'insufficientSamples'
  if (result.matchedColumns !== result.checkedColumns || extra > 8) return 'curveMismatch'
  return 'matched'
}

// Verify measured output independently of the completion claim. A non-match requires
// review of the indicated events, including equivalent expressions or unusual windows.
function auditPlot(rows, replay, setup, expected) {
  const steps = rows.filter(r => r.type === 'sandbox_step' && r.role === 'sandbox')
  const latest = steps.at(-1)
  const scope = ['runId', 'conversation', 'task', 'instance', 'session', 'revision', 'attempt']
  const frames = steps.filter(r => r.status === 'ok' && r.receipt && r.display &&
    scope.every(key => r[key] != null && r[key] === latest[key]))
  const graph = frames.findLast(r => r.display.kind === 'graph')
  const forms = frames.filter(r => r.display.kind === 'form')
  const equation = forms.findLast(r => r.eventId < graph?.eventId && /Y\d+\s*\(|No Equ\./i.test(r.display.text))
  const window = forms.findLast(r => /[HV][−-]View:/i.test(r.display.text))
  const result = { verified: false, equationEvent: equation?.eventId, windowEvent: window?.eventId,
    graphEvent: graph?.eventId, bounds: window && windowBounds(window.display.text),
    checkedColumns: 0, matchedColumns: 0 }
  if (!graph) return { ...result, reason: 'missingGraph' }
  const entry = /^Y\d+\(([A-Z])\)=(SIN|COS)\(\1\)$/m.exec(equation?.display.text.replaceAll(' ', '') ?? '')
  if (entry?.[2] !== expected) {
    return { ...result, reason: 'missingEquation' }
  }
  if (!result.bounds && !replay) return { ...result, reason: 'missingWindow' }
  const key = graph.image?.data?.$image
  const data = key && rows.find(r => r.runId === graph.runId && r.eventId <= graph.eventId && r.traceImages?.[key])
    ?.traceImages[key]
  if (typeof data !== 'string' || 'i-' + createHash('sha256').update(data).digest('hex') !== key) {
    return { ...result, reason: 'missingLCD' }
  }
  let lcd
  try { lcd = readLCD(data) } catch { /* A damaged attachment supplies no usable pixels. */ }
  if (!lcd) return { ...result, reason: 'invalidLCD' }
  if (!result.bounds) {
    // A separate cold replay supplies only the window. Never infer it from a default
    // or insert a replay screen into the live trace. Check every original LCD pixel.
    const batches = plotGestures(rows, graph.eventId, setup)
    let copy
    try { copy = readLCD(replay.graph) } catch { /* Reject an unreadable replay. */ }
    if (window || !batches.length || !isDeepStrictEqual(batches, replay.gestures) || !isDeepStrictEqual(copy, lcd))
      return { ...result, reason: 'replayMismatch' }
    result.bounds = windowBounds(replay.window ?? '')
    if (!result.bounds) return { ...result, reason: 'missingWindow' }
    result.windowSource = 'independentReplay'
  }
  const reason = inspectCurve(lcd, result, expected === 'COS' ? Math.cos : Math.sin)
  return { ...result, verified: reason === 'matched', reason }
}

export const auditSinePlot = (rows, replay, setup = []) => auditPlot(rows, replay, setup, 'SIN')
export const auditCosinePlot = (rows, replay, setup = []) => auditPlot(rows, replay, setup, 'COS')

export function plotGestures(rows, graphEvent, setup = []) {
  const all = rows.filter(r => r.type === 'sandbox_step' && r.eventId <= graphEvent)
  // A restart really boots a clean machine. A restored checkpoint has no such replay base.
  const restart = all.findLastIndex(s => s.stage === 'restart' && s.status === 'ok')
  const steps = restart < 0 ? all : all.slice(restart)
  const prefix = restart < 0 ? setup : []
  if (!steps.length || (restart < 0 && steps[0].stage !== 'start') ||
      steps[0].display?.kind !== (prefix.length ? 'mainStack' : 'prompt') ||
      steps.some(s => s.attempt !== steps[0].attempt || s.session !== steps[0].session || s.runId !== steps[0].runId)) return []
  return [...prefix, ...steps.filter(s => s.confirmed?.length).map(s => s.confirmed)]
}
