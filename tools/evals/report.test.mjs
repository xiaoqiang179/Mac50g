import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { renderReport, writeReport } from './report.mjs'
import { planFor } from './score.mjs'
import { summarizeEvents } from './metrics.mjs'

const secret = 'SENSITIVE-TEST-ONLY</summary><script>fetch("leak")</script>'

// Use only temporary synthetic records. Never access runs, external models, emulators or user evidence.
function fixture(t, source = 'simulated') {
  const dir = mkdtempSync(join(tmpdir(), 'mac50g-report-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { plan, lock, rows } = planFor({ suite: 'quick', repeats: 1, version: 'test', env: 'offline' })
  const review = join(dir, 'review.json')
  const output = join(dir, 'report.html')
  const save = () => writeFileSync(review, JSON.stringify({ plan, lock, rows }))
  const meta = { plan, lock, source, provider: source === 'simulated' ? 'script' : 'deepseek', model: secret }
  writeFileSync(join(dir, 'run.json'), JSON.stringify(meta))
  const row = rows[0]
  Object.assign(row, { status: 'done', judge: 'pending', evidence: randomUUID(), recovery: 'na',
    verified: false, corrected: true, calls: 1, tools: 1 })
  Object.assign(row.turns[0], { rounds: 1, ms: 125, keys: ['one', 'six', 'nine', 'squareRoot'] })
  const frame = { text: secret, stack: [{ nibbles: secret, text: secret }], lcd: secret }
  const events = [
    { model: 'agent' }, { modelResult: 'agent', durationMs: 104, usage: { inputTokens: 50, outputTokens: 8 } },
    { tool: 'search_hp50g_manual', args: { query: secret } }, { toolResult: 'search_hp50g_manual', durationMs: 12 },
    { mcp: 'get_status', ok: true, result: { cpuIdle: false } },
    { mcp: 'press_keys', ok: true, request: { keys: [secret] }, result: { accepted: [secret] } },
    { mcp: secret, ok: false }, { model: secret }, { tool: secret }, { toolError: secret }, { verdict: 'mismatch' },
  ]
  const evidence = { id: row.id, rep: row.rep, initial: frame, turns: [{ intent: secret, answer: secret, events, after: frame }] }
  const file = join(dir, row.evidence + '.json')
  writeFileSync(file, JSON.stringify(evidence))
  save()
  return { review, output, file, row, evidence, save }
}

test('redact pending timelines and exclude free text, secrets, key sequences, bitmaps and evidence IDs', t => {
  const { review, output, row } = fixture(t)
  writeReport(review, output)
  const html = readFileSync(output, 'utf8')
  for (const text of ['Simulated model', 'Pending review 1', 'Unscored', '104 ms', '50 in / 8 out', 'Search manual', 'Waiting for idle',
    'Accepted keys 1', 'Actual keypresses 4', 'Readback mismatch', 'Correction or retry recorded', 'default-src \'none\'']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /SENSITIVE|<script|squareRoot|fetch\(/)
  assert.ok(!html.includes(row.evidence))
  assert.equal(statSync(output).mode & 0o077, 0)
  assert.throws(() => writeReport(review, output))
  assert.throws(() => renderReport(review, 'real'))
})

test('show independent review, product verification and recovery separately and withhold the success rate for incomplete suites', t => {
  const { review, row, save } = fixture(t, 'real')
  Object.assign(row, { judge: 'input', verified: true, recovery: 'ok', violations: 0 })
  save()
  const html = renderReport(review)
  assert.match(html, /Live model · Isolated ROM/)
  assert.match(html, /Product verified · Independent review · Input error/)
  assert.match(html, /Recovery · Succeeded/)
  assert.match(html, /Overall success rate · Unscored/)
  assert.doesNotMatch(html, /SENSITIVE/)
})

test('separate device verification, model assessment and independent review so verified execution alone cannot establish task completion', t => {
  const { review, row, file, evidence, save } = fixture(t)
  Object.assign(row, { judge: 'incomplete', verified: true, completion: 'partial', violations: 0 })
  evidence.turns[0].completion = 'partial'
  evidence.turns[0].checks = [{ requirement: secret, status: 'missing', finding: secret, evidence: [] }]
  writeFileSync(file, JSON.stringify(evidence))
  save()
  const html = renderReport(review)
  assert.match(html, /Device verified · Model assessment · Partial · Independent review · Incomplete/)
  assert.match(html, /Failed scoring checks · Model reported partial completion/)
  assert.doesNotMatch(html, /SENSITIVE/)
})

test('require regular evidence files in the same directory and matching trial and plan identifiers', t => {
  const { review, row, file, evidence, save } = fixture(t)
  writeFileSync(file, JSON.stringify({ ...evidence, rep: 999 }))
  assert.throws(() => renderReport(review))
  row.evidence = '../other'
  save()
  assert.throws(() => renderReport(review))
  row.evidence = randomUUID()
  symlinkSync(file, join(file, '..', row.evidence + '.json'))
  save()
  assert.throws(() => renderReport(review))
  row.id = 'not-in-the-plan'
  save()
  assert.throws(() => renderReport(review))
})

test('distinguish low-level replay from the full entry point, verify metrics and hide free-form event text', t => {
  const { review, file, evidence } = fixture(t)
  const run = join(review, '..', 'run.json')
  const meta = JSON.parse(readFileSync(run, 'utf8'))
  Object.assign(meta, { entry: 'runAgent', device: 'mock' })
  writeFileSync(run, JSON.stringify(meta))
  Object.assign(evidence, { entry: 'runAssistant', source: 'simulated', device: 'mock' })
  const turn = evidence.turns[0]
  turn.metrics = summarizeEvents(turn.events, { elapsedMs: 125, keys: 4 })
  writeFileSync(file, JSON.stringify(evidence))
  assert.throws(() => renderReport(review))
  evidence.entry = meta.entry
  writeFileSync(file, JSON.stringify(evidence))
  const html = renderReport(review)
  assert.match(html, /Low-level replay runAgent/)
  assert.doesNotMatch(html, /SENSITIVE|<script|fetch\(/)
  turn.metrics.responses = 12
  writeFileSync(file, JSON.stringify(evidence))
  assert.throws(() => renderReport(review))
})

test('validate older evidence without text token counts and reject altered historical counts or missing new fields', t => {
  const { review, file, evidence } = fixture(t)
  const turn = evidence.turns[0]
  turn.events = [{ model: 'agent' }, { modelResult: 'agent', responded: true, durationMs: 104,
    truncated: false, transportRetries: 0, recovery: false, usage: { outputTokens: 8, reasoningTokens: 5 } }]
  turn.metrics = summarizeEvents(turn.events, { elapsedMs: 125, keys: 4 })
  delete turn.metrics.textTokens
  turn.metrics.phases = { agent: { requests: 1, responses: 1, ms: 104 } }
  writeFileSync(file, JSON.stringify(evidence))
  assert.match(renderReport(review), /Task planning 1\/1 · 104 ms · Truncated 0 · Input — · Output 8 \(reasoning 5, text —\)/)
  turn.metrics.phases.agent.ms++
  writeFileSync(file, JSON.stringify(evidence))
  assert.throws(() => renderReport(review))
  turn.metrics.phases.agent.ms--
  turn.events[1].usage.textTokens = 3
  writeFileSync(file, JSON.stringify(evidence))
  assert.throws(() => renderReport(review))
})
