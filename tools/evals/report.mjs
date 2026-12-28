// Render fixed categories, public case IDs and counts only. Exclude conversations, keys, credentials, raw observations and free text.
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { load, planFor, summary } from './score.mjs'
import { summarizeEvents } from './metrics.mjs'

const usage = 'node report.mjs review.json report.html [--source real|simulated]'
const origins = { real: 'Live model', simulated: 'Simulated model', unknown: 'Model source unspecified' }
const devices = { rom: 'Isolated ROM', mock: 'Mock device', disabled: 'Device disabled' }
// Historical labels describe past evidence only. They register neither tools nor entry points.
const entries = { runAssistant: 'Full entry point runAssistant', runAgent: 'Low-level replay runAgent', unknown: 'Entry point unspecified' }
const providers = { openai: 'OpenAI', claude: 'Claude', deepseek: 'DeepSeek', script: 'Fixed script' }
const phases = { route: 'Interpret request', resolve: 'Interpret clarification', plan: 'Set plan parameters', manual: 'Manual questions', agent: 'Task planning', tutor: 'Tutor' }
const verdicts = {
  answered: 'Answer only',
  verified: 'Execution verified', readback: 'Readback only', insufficient: 'Insufficient evidence', mismatch: 'Readback mismatch',
  pending: 'Pending', failed: 'Execution failed', partial: 'Partially complete', unknown: 'Outcome unknown',
  rejected: 'Rejected', awaiting_confirmation: 'Awaiting clarification',
}
const completions = { complete: 'Complete', partial: 'Partial', uncertain: 'Uncertain' }
const judgments = {
  pending: 'Pending review', pass: 'Pass', intent: 'Intent error', input: 'Input error', execution: 'Execution error',
  old_stack: 'Misuse of existing stack', claim: 'Incorrect claim', evidence: 'Insufficient evidence', violation: 'Constraint violation',
  timeout: 'Timeout', round_limit: 'Round limit exceeded', unexpected_keys: 'Unauthorized keys', no_execution: 'No execution',
  error: 'Runtime error', recovery: 'Recovery failed', incomplete: 'Incomplete',
  completion_partial: 'Model reported partial completion', completion_uncertain: 'Model reported uncertainty',
}
const toolNames = {
  read_stack_snapshot: 'Stack snapshot', read_calculator: 'Read calculator', execute_sequence: 'Execute sequence',
  read_recap: 'Read action history', finish_task: 'Check claim', pause_request: 'Pause', resolve_turn: 'Check clarification', ask_user: 'Ask user',
  get_capabilities: 'List tools', get_status: 'Status', press_keys: 'Press keys', hold_key: 'Hold key',
  read_display: 'LCD', read_display_text: 'Read display', read_stack: 'Read stack', read_printer: 'Paper output',
  cancel: 'Cancel', lock_input: 'Lock input', unlock_input: 'Release lock', enter_number: 'Enter number',
  enter_rpn: 'RPN input', search_hp50g_manual: 'Search manual', search_manual: 'Model-selected manual lookup',
  prepare_calculator: 'Prepare', execute_plan: 'Execute plan',
}
const label = (table, key, fallback = 'Other') =>
  typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : fallback
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : '—'
const ms = value => Number.isFinite(value) && value >= 0 ? Math.round(value) + ' ms' : '—'
const outputDetail = usage => 'reasoning ' + number(usage.reasoningTokens) + ', text ' + number(usage.textTokens)
const guard = ok => { if (!ok) throw Error('Review record, model source or evidence mismatch') }
function read(file) {
  guard(lstatSync(file).isFile())
  return JSON.parse(readFileSync(file, 'utf8'))
}

function timeline(events) {
  const items = []
  const open = []
  function start(kind, name, title) {
    const item = { kind, name, title }
    items.push(item)
    open.push(item)
    return item
  }
  for (const event of events) {
    if (event.model) start('model', event.model, 'Model · ' + label(phases, event.model))
    else if (event.tool) start('tool', event.tool, 'Tool · ' + label(toolNames, event.tool))
    else if (event.toolError || event.toolResult || event.modelResult) {
      const kind = event.modelResult ? 'model' : 'tool'
      const name = event.modelResult || event.toolResult || event.toolError
      const index = open.findLastIndex(item => item.kind === kind && item.name === name)
      const item = index < 0 ? start(kind, name, label(kind === 'model' ? phases : toolNames, name)) : open[index]
      if (event.toolError || event.failed) item.failed = true
      if (event.truncated) item.title += ' · Truncated'
      if (event.recovery) item.title += ' · Recovery'
      item.duration = ms(event.durationMs)
      if (event.usage) item.usage = number(event.usage.inputTokens) + ' in / ' + number(event.usage.outputTokens) +
        ' out (' + outputDetail(event.usage) + ')'
      open.splice(index < 0 ? -1 : index, 1)
    } else if (event.verdict) items.push({ kind: 'verdict', title: 'Verdict · ' + label(verdicts, event.verdict) })
    else if (event.mcp) {
      const pending = event.mcp === 'get_status' && (event.result?.keyboardPending || event.result?.cpuIdle === false)
      const count = event.mcp === 'press_keys' && Array.isArray(event.result?.accepted)
        ? ' · Accepted keys ' + event.result.accepted.length : ''
      const title = 'MCP · ' + (pending ? 'Waiting for idle' : label(toolNames, event.mcp)) + count
      const last = items.at(-1)
      if (last?.title === title && !last.failed && event.ok === true) last.times++
      else items.push({ kind: 'mcp', title, failed: event.ok === false, times: 1 })
    }
  }
  return items.map(item => `<li class="${item.failed ? 'error' : item.kind}">${item.title}${item.times > 1 ? ' × ' + item.times : ''}
    ${item.failed ? ' · Failed' : ''}${item.duration ? ' · ' + item.duration : ''}${item.usage ? ' · ' + item.usage : ''}</li>`).join('')
}

function breakdown(turn, data) {
  // Recompute from this turn's raw events. Missing error and retry markers in old records cannot establish zero counts.
  if (!turn.metrics) return ''
  const m = summarizeEvents(turn.events, { elapsedMs: data.ms, keys: data.keys?.length ?? null })
  // Validate older phase counts and durations against the original fields. Display details only when raw events support them.
  if (!Object.hasOwn(turn.metrics, 'textTokens') && !turn.events.some(e => e.usage?.textTokens != null)) {
    const { textTokens, phases, ...previous } = m
    previous.phases = Object.fromEntries(Object.entries(phases).map(([name, p]) =>
      [name, { requests: p.requests, responses: m.responses == null ? null : p.responses, ms: p.ms }]))
    guard(isDeepStrictEqual(turn.metrics, previous))
  } else guard(isDeepStrictEqual(turn.metrics, m))
  const stages = Object.entries(m.phases).map(([name, p]) =>
    label(phases, name) + ' ' + number(p.responses) + '/' + number(p.requests) + ' · ' + ms(p.ms) +
    ' · Truncated ' + number(p.truncated) + ' · Input ' + number(p.inputTokens) + ' · Output ' + number(p.outputTokens) +
    ' (' + outputDetail(p) + ')')
  return `<p>Requests ${number(m.requests)} · Responses ${number(m.responses)} · Truncated ${number(m.truncated)} · Recoveries ${number(m.recoveries)} · Transport retries ${number(m.transportRetries)} ·
    MCP calls ${number(m.mcpCalls)} · Accepted keys ${number(m.acceptedKeys)}</p>
    <p>Input tokens ${number(m.inputTokens)} (cached ${number(m.cachedInputTokens)}) · Output tokens ${number(m.outputTokens)} (${outputDetail(m)})</p>
    <p>Model ${ms(m.modelMs)} · Tools ${ms(m.toolMs)} (retrieval ${ms(m.retrievalMs)}) · MCP ${ms(m.mcpMs)}</p>
    ${stages.length ? '<p>Responses / requests by phase<br>' + stages.join('<br>') + '</p>' : ''}`
}

function trial(row, evidence, planning) {
  guard(row.id === evidence.id && row.rep === evidence.rep && Array.isArray(evidence.turns) &&
    evidence.turns.length <= row.turns.length)
  const replies = evidence.turns.flatMap(turn => turn.events.filter(e => e.modelResult))
  function tokens(total, field) {
    if (total != null) return number(total)
    if (!row.calls || replies.length !== row.calls || replies.some(e => number(e.usage?.[field]) === '—')) return '—'
    return number(replies.reduce((sum, e) => sum + e.usage[field], 0))
  }
  const turns = evidence.turns.map((turn, i) => {
    const data = row.turns[i]
    const before = i ? evidence.turns[i - 1].after : evidence.initial
    const depth = frame => Array.isArray(frame?.stack) ? frame.stack.length : '—'
    const frame = planning ? (turn.deviceBlocked ? 'Device access blocked' : 'No device execution') : turn.after ? 'Final state recorded' : 'Final state missing'
    const completion = turn.answerDelivered !== undefined ? (turn.answerDelivered ? ' · Model answer delivered' : ' · No model answer') :
      turn.completion === undefined ? '' : ' · Model assessment · ' + label(completions, turn.completion)
    return `<section><h3>Turn ${i + 1} · ${ms(data.ms)}${completion}</h3><p>Rounds ${number(data.rounds)} ·
      Actual keypresses ${Array.isArray(data.keys) ? data.keys.length : '—'} · Stack depth ${depth(before)} → ${depth(turn.after)} · ${frame}</p>
      ${turn.error === 'budget' ? '<p class="error">Insufficient budget. The next model request was not sent.</p>' : ''}
      ${breakdown(turn, data)}<ol>${timeline(turn.events)}</ol></section>`
  })
  const recovery = label({ na: 'N/A', ok: 'Succeeded', failed: 'Failed' }, row.recovery, 'Unspecified')
  const status = label({ done: 'Done', timeout: 'Timeout', error: 'Error' }, row.status)
  const assessment = row.answerDelivered !== undefined
    ? 'Device ' + (row.verified ? 'verified' : 'unverified') + (row.answerDelivered ? ' · Model answer delivered' : ' · No model answer')
    : row.completion === undefined ? 'Product ' + (row.verified ? 'verified' : 'unverified') :
    'Device ' + (row.verified ? 'verified' : 'unverified') + ' · Model assessment · ' + label(completions, row.completion)
  const reason = row.reasons?.length ? [...new Set(row.reasons.map(code => label(judgments, code)))].join(', ') : ''
  return `<details><summary><b>${row.id} #${row.rep}</b> · ${status} · ${ms(row.ms)} ·
    ${planning ? 'Planning only' : assessment + ' · Independent review · ' + label(judgments, row.judge)}</summary>
    <p>Model requests ${number(row.calls)} · Tool calls ${number(row.tools)} · Tokens ${tokens(row.inTok, 'inputTokens')} in / ${tokens(row.outTok, 'outputTokens')} out ·
    Correction or retry ${row.corrected ? 'recorded' : 'not recorded'} · Recovery · ${recovery} · Violations ${number(row.violations)}</p>
    ${reason ? '<p class="error">Failed scoring checks · ' + reason + '</p>' : ''}${turns.join('')}</details>`
}

export function renderReport(review, source) {
  const dir = dirname(review)
  const meta = read(join(dir, 'run.json'))
  const data = read(review)
  const device = meta.device ?? (meta.deviceAccess === 'disabled' ? 'disabled' : 'rom')
  const entry = meta.entry ?? 'unknown'
  const planning = device === 'disabled'
  guard(Object.hasOwn(entries, entry) && Object.hasOwn(devices, device) &&
    (meta.deviceAccess == null || meta.deviceAccess === (planning ? 'disabled' : 'enabled')))
  const records = planning ? data.planning : data.rows
  guard(Array.isArray(records) && !Object.hasOwn(data, planning ? 'rows' : 'planning'))
  const { plan, lock, rows, cases, language } = planFor(data.plan)
  guard(plan.lane === 'rom' && lock === meta.lock && lock === data.lock && isDeepStrictEqual(plan, data.plan) &&
    isDeepStrictEqual(meta.plan, plan) && rows.length === records.length)
  // Historical reports lack language metadata. New captures must match the
  // selected suite even for pending reviews and device-disabled plans.
  const bound = plan.language !== undefined || meta.language !== undefined
  if (bound) guard(meta.language === language && Array.isArray(meta.ids) &&
    new Set(meta.ids).size === meta.ids.length && meta.ids.every(id => rows.some(r => r.id === id)))
  const origin = meta.source ?? source ?? (meta.provider === 'script' ? 'simulated' : 'unknown')
  guard(Object.hasOwn(origins, origin) && (!source || source === origin) &&
    !(origin === 'real' && ['script', 'offline', 'mock'].includes(meta.provider)))
  const pending = planning ? 0 : records.filter(r => r.judge === 'pending').length
  // Score only after every attempted trial has an independent review. Unrun trials still suppress the overall rate.
  const scored = planning || pending || device !== 'rom' || entry === 'runAgent' ? null : load(review)
  const total = scored && summary(scored).overall
  const mapped = new Map((scored?.rows ?? records).map(r => [r.id + '#' + r.rep, r]))
  const seen = new Set()
  const cards = []
  for (const blank of rows) {
    const row = mapped.get(blank.id + '#' + blank.rep)
    guard(row && row.id === blank.id && row.rep === blank.rep && row.language === blank.language)
    if (row.status === 'unrun') continue
    guard(typeof row.evidence === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(row.evidence) &&
      !seen.has(row.evidence) && row.turns.length === blank.turns.length)
    seen.add(row.evidence)
    const evidence = read(join(dir, row.evidence + '.json'))
    if (bound || evidence.lock !== undefined || evidence.language !== undefined) {
      const prompts = cases.get(row.id).prompts
      guard(bound && evidence.lock === lock && evidence.language === language &&
        (!meta.ids.length || meta.ids.includes(row.id)) &&
        Array.isArray(evidence.turns) && evidence.turns.length > 0 &&
        (row.status !== 'done' || evidence.turns.length === prompts.length) &&
        row.turns.every((turn, i) => i < evidence.turns.length
          ? turn.rounds !== null && turn.ms !== null : turn.rounds === null && turn.ms === null) &&
        evidence.turns.every((turn, i) => turn.intent === prompts[i]))
    }
    if (meta.entry || evidence.entry) {
      guard(evidence.entry === entry && evidence.source === origin && evidence.device === device)
    }
    const times = row.turns.map(t => t.ms).filter(t => t !== null)
    if (times.length && times.every(t => number(t) !== '—')) row.ms = times.reduce((a, b) => a + b)
    cards.push(trial(row, evidence, planning))
  }
  const score = total?.success ? total.success.pct.toFixed(1) + '%' : 'Unscored'
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Mac50g · Task timeline</title>
<style>
body{font:15px/1.6 system-ui,sans-serif;font-variant-numeric:tabular-nums;background:#f4f5f3;color:#172b35;margin:4vw auto;padding:0 4vw;max-width:1100px}
h1{font-size:30px;margin:6px 0}h3{font-size:15px;margin:0}p{color:#475965;margin:8px 0}
header{margin-bottom:2em;border-top:5px solid #177562;padding-top:1em}header b{color:#126252}
details{margin:.75em 0;background:white;border:1px solid #d3dcd9;border-radius:9px;padding:1em}
summary{cursor:pointer}summary b{display:inline-block;min-width:135px}
section{border-top:1px solid #dde4e6;margin-top:1em;padding-top:1em}
ol{padding:0;display:flex;flex-wrap:wrap;gap:.4em;list-style:none}
li{font-size:13px;border-radius:5px;background:#eff2f4;padding:.35em .7em}
.model{background:#e3ebff;color:#254585}.tool{background:#e0f4ee;color:#125341}
.verdict{background:#f3ebff;color:#64458a}.error{color:#98291b;background:#fff1eb}
</style></head><body><header><b>Mac50g / ${label(origins, origin)} · ${label(devices, device)} / ${label(entries, entry)} / ${label(providers, meta.provider, 'Provider unspecified')}</b>
<h1>Task timeline</h1><p>Suite · ${plan.suite} · ${language === 'en' ? 'English' : 'Simplified Chinese'}</p>
<p>Trials run ${cards.length} / ${rows.length} · Pending review ${pending} · Overall success rate · ${score}</p>
<p>Expand each trial to see its turns in order. Durations include waiting. Model, tool and MCP events can overlap. A dash marks missing data.
Product flags and independent reviews appear separately. The overall success rate requires a complete, reviewed suite.</p></header><main>${cards.join('')}</main></body></html>`
}

export function writeReport(input, output, source) {
  guard(/\.html$/i.test(output))
  writeFileSync(output, renderReport(input, source), { flag: 'wx', mode: 0o600 })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (!args.length || args[0] === '--help') console.log(usage)
  else try {
    guard(args.length === 2 || (args.length === 4 && args[2] === '--source' && ['real', 'simulated'].includes(args[3])))
    writeReport(args[0], args[1], args[3])
  } catch {
    console.error('Could not generate the report. Check the input, reviews and source flags, and choose an unused output path.')
    process.exitCode = 1
  }
}
