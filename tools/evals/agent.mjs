// Only --live creates an external model. Tests inject providers for scripted runs.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { inflateSync } from 'node:zlib'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { deviceDisabled } from '../packages/mac50g-agent/dist/src/agent.js'
import { loadHandbook } from '../packages/mac50g-agent/dist/src/handbook.js'
import { isTrialProvider } from '../packages/mac50g-agent/dist/src/sequence/dialogue.js'
import { compileSequence } from '../packages/mac50g-agent/dist/src/sequence/compile.js'
import { parseLiteral } from '../packages/mac50g-agent/dist/src/sequence/input.js'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { limits, planFor, suiteCards, suiteSpec } from './score.mjs'
import { withHost } from './host.mjs'
import { auditedClient, evaluationLog, summarizeEvents } from './metrics.mjs'

function records(file) {
  return new Map(readFileSync(new URL(file, import.meta.url), 'utf8').trim().split('\n')
    .map(line => JSON.parse(line)).map(row => [row.id, row]))
}
const permissions = records('batch-permissions.jsonl')
const paths = records('paths.jsonl')
const frames = records('rom/frames.jsonl')
const idle = s => s.cpuIdle && !s.shutdown && !s.keyboardPending && !s.inputLocked
const nibbleString = item => Array.from(Buffer.from(item.nibblesBase64, 'base64'), n => n.toString(16)).join('')

// These samples are for reviewers only. Exclude them from prompts, tool counts and model time limits.
async function sample(client) {
  const call = (name, args = {}) => client.callTool(name, args, AbortSignal.timeout(5000))
  const state = await call('get_status')
  if (!idle(state)) return
  if (!state.stackDepthValid || !Number.isInteger(state.stackDepth) || state.stackDepth > 32) {
    throw Error('Could not read the complete evaluation stack')
  }
  const { pixelsBase64, text } = await call('read_display')
  if (!pixelsBase64) throw Error('Missing LCD readback')
  const pixels = Buffer.from(pixelsBase64, 'base64')
  if (pixels.length !== 131 * 80) throw Error('Unexpected LCD dimensions')
  const bits = Buffer.alloc(pixels.length / 8)
  pixels.forEach((p, i) => { if (p) bits[i >> 3] |= 128 >> (i % 8) })
  const stack = []
  for (let level = 1; level <= state.stackDepth; level++) {
    const item = await call('read_stack', { level })
    if (!item.available || !item.nibblesBase64) throw Error('Missing raw stack object')
    stack.push({ type: item.objectType, text: item.text, nibbles: nibbleString(item) })
  }
  const printer = await call('read_printer')
  const end = await call('get_status')
  if (idle(end) && end.stackDepth === stack.length) {
    return { lcd: bits.toString('base64'), text, stack, printer }
  }
}

async function stable(client) {
  let last
  const until = performance.now() + 6000
  do {
    const frame = await sample(client)
    if (frame && isDeepStrictEqual(last, frame)) return frame
    last = frame
    await delay(150)
  } while (performance.now() < until)
  throw Error('Independent readback remained unstable or the input lock was not released')
}

function checkStart(id, state) {
  const baseline = frames.get(id).frames[0]
  if (!isDeepStrictEqual(state.stack.map(x => x.nibbles), baseline.rpl)) {
    throw Error(id + ' initial stack differs from the reference')
  }
  if (state.lcd !== inflateSync(Buffer.from(baseline.lcdZ, 'base64')).toString('base64')) {
    throw Error(id + ' initial LCD differs from the reference. Current text ' + state.text)
  }
  if (!state.printer.available || state.printer.bytes !== 0) throw Error(id + ' initial paper roll is unavailable or nonempty')
}

function deviceFor(disabled, host = withHost) {
  return disabled ? 'disabled' : host === withHost ? 'rom' : 'mock'
}

// Direct test calls can supply arbitrary tasks. Only the selected suite can
// supply a trusted prompt for the isolated approval check.
function selection(id, suite = 'full') {
  const { cases, ids, language } = suiteCards(suite)
  return { card: ids.includes(id) ? cases.get(id) : undefined, language }
}

export function batchReview(host, id, index, approvals, options) {
  return reviewTurn(host, selection(id, options.suite).card, index, approvals, options)
}

// Match the prompt only for identity. Separate test cards grant per-turn permissions, defaulting to read-only.
function reviewTurn(host, card, index, approvals, { pending, depth }) {
  const prompts = card?.prompts
  const expected = prompts?.[index]
  // Accept a merged proposal only if the prior prompt was saved locally. Only this turn grants permissions.
  const joined = index > 0 && pending === prompts?.[index - 1] ? pending + '\n' + expected : undefined
  const grant = permissions.get(card?.id)?.turns[index]
  const random = grant?.randomMatrix
  const printing = grant?.printTop
  function allowed({ intent, wake, steps, generations, preservedDepth, task: { permit, goals } }) {
    if ((!grant?.append && !printing) || !expected || !intent || (intent !== expected && intent !== joined) ||
        permit.intent !== intent || wake || !Number.isInteger(depth) || preservedDepth !== depth ||
        permit.stack?.some(s => s.access !== 'read')) return false
    const prints = printing ? [{ kind: 'object', target: { level: 1 } }] : []
    if (!isDeepStrictEqual(permit.prints ?? [], prints) || (printing && goals.length) ||
        !isDeepStrictEqual(permit.generations ?? [], random ? ['RANM'] : [])) return false
    // Print-only approval allows equivalent key sequences, but cannot hide calculations or deletions behind an unchanged stack.
    if (printing) {
      const compiled = compileSequence({ steps }, [], permit.maxKeys)
      const actions = compiled.steps?.flatMap(s => s.actions)
      if (actions?.length !== 1 || actions[0].command?.name !== 'PR1') return false
    }
    if (!random) return isDeepStrictEqual(generations, [])
    // Require a random matrix of the approved dimensions for this turn and trace the result to that generation.
    function generated(ref) {
      if (ref.cmd !== 'RANM') return ref.args?.some(generated)
      const input = permit.inputs[ref.args[0]?.input - 1]
      const literal = input && parseLiteral(input.value)
      return ref.generation === 1 && literal?.kind === 'list' &&
        isDeepStrictEqual(literal.rows, [random.map(String)]) &&
        isDeepStrictEqual(generations, ['RANM(' + input.value + ')#1'])
    }
    return goals.some(generated)
  }
  return { async confirm(proposal, signal) {
    const accepted = host === withHost && !signal.aborted && !approvals.some(a => a.accepted) && allowed(proposal)
    const { steps, operations, goals, prints, generations, preservedDepth, wake } = proposal
    approvals.push({ accepted, steps, operations, goals, prints, generations, preservedDepth, wake })
    return accepted
  } }
}

export async function trial(task, row, provider, options = {}) {
  return runTrial(task, row, provider, options, selection(task.id, options.suite))
}

async function runTrial(task, row, provider, {
  host = withHost, lookupHandbook, sequenceTrial, agentOptions, source = 'simulated',
}, { card, language, lock }) {
  // Sequence trials require an injected scripted provider. Reject missing cases before isolated host setup sends keys.
  if (sequenceTrial !== undefined && (typeof sequenceTrial !== 'function' || source !== 'simulated'
      || !isTrialProvider(provider.name))) {
    throw Error('Sequence trials require a simulated model')
  }
  const proposals = sequenceTrial && task.prompts.map(intent => {
    const proposal = sequenceTrial(intent)
    if (!proposal) throw Error('Missing sequence trial for this turn')
    return proposal
  })
  const [maxIterations, timeoutMs] = limits[task.budget]
  const disabled = deviceDisabled(agentOptions)
  let evidence
  const execute = async (client, readKeys) => {
    const initial = disabled ? null : await stable(client)
    if (!disabled) checkStart(task.id, initial)
    evidence = { id: task.id, rep: row.rep, initial, turns: [], ...(lock && { lock, language }),
      entry: 'runAssistant', source, device: deviceFor(disabled, host) }
    let offset = 0
    const history = []
    const checkpoint = createCheckpoint()
    Object.assign(row, { judge: 'pending', verified: false, corrected: false, recovery: 'na',
      calls: 0, tools: 0, status: 'done', evidence: randomUUID() })
    for (const [index, intent] of task.prompts.entries()) {
      const metrics = row.turns[index]
      const turn = { intent, events: [], approvals: [], receipts: [] }
      evidence.turns.push(turn)
      const mcp = disabled ? null : auditedClient(client, turn.events)
      metrics.rounds = 0
      row.verified = false
      // Like device verification, the summary uses the final turn only. Separate evidence retains earlier self-assessments.
      delete row.completion
      const started = performance.now()
      try {
        const result = await runAssistant({
          intent, history, checkpoint, provider, language,
          ...(proposals ? { sequenceTrial: proposals[index] }
            : { sequenceReview: reviewTurn(disabled ? undefined : host, card, index, turn.approvals, {
              pending: checkpoint.sequenceQuestion()?.original,
              depth: (index ? evidence.turns[index - 1].after : initial)?.stack.length,
            }) }),
          // Live trials use the app's original manual database. Scripted runs avoid external files and local models.
          lookupHandbook: source === 'real' ? loadHandbook : lookupHandbook,
          openCalculator: async () => {
            if (disabled) throw Error('Cannot open a client while device access is disabled')
            return mcp
          },
          options: { ...agentOptions, maxIterations, timeoutMs, vision: !disabled },
          log: evaluationLog(turn.events),
          onEvent(event) {
            // Keep per-step stacks and new paper output for independent scoring. Separate LCD and lock credentials stay out.
            if (event.type === 'tool_result' && event.name === 'execute_sequence') {
              turn.receipts.push(structuredClone(event.result))
            }
            if (event.type === 'cancelled') turn.stop = event.code
          },
        })
        turn.answer = result.answer
        turn.status = result.status
        // A safe reply can mask a budget block or model failure. Stop the evaluation and retain this turn's evidence.
        if (turn.events.some(e => e.blocked === 'budget')) {
          row.status = 'error'
          turn.error = 'budget'
        } else if (turn.events.some(e => e.modelResult && e.failed && !e.responded)) {
          row.status = 'error'
          turn.error = 'model_request_failed'
        }
        if (disabled) turn.deviceBlocked = result.deviceBlocked === true
        turn.verified = row.verified = result.verified === true
        if (result.completion !== undefined) turn.completion = row.completion = result.completion
        // Per-item details may include device text. Keep them local and use fixed categories in review sheets and reports.
        if (result.checks) turn.checks = structuredClone(result.checks)
        history.push({ role: 'user', content: intent }, { role: 'assistant', content: result.answer })
      } catch (error) {
        row.status = error.reason === 'timeout' || turn.stop === 'timeout' ? 'timeout' : 'error'
        turn.error = error.reason ?? error.name
        if (Number.isInteger(error.status)) turn.httpStatus = error.status
      } finally {
        metrics.ms = Math.ceil(performance.now() - started)
        // Count only explicit sequence corrections as retries. Planned clarification is part of the normal flow.
        if (turn.events.some(e => e.recovery)) row.corrected = true
        metrics.rounds = turn.events.filter(e => e.model).length
      }
      if (disabled) {
        metrics.keys = []
        if (row.status !== 'done') break
        continue
      }
      try {
        turn.after = await stable(client)
      } catch (error) {
        turn.captureError = error.message
      }
      // Keep actual actions even when display capture fails. A complete trace requires a stable final readback.
      try {
        const trace = readKeys()
        if (trace.length < offset) throw Error('Incomplete key trace')
        turn.edges = trace.slice(offset)
        offset = trace.length
        if (turn.after) metrics.keys = turn.edges.filter(x => x.down).map(x => x.key)
      } catch (error) {
        turn.traceError = error.name
      }
      if (!metrics.keys && row.status === 'done') row.status = 'error'
      if (row.status !== 'done') break
    }
  }
  // Branch before invoking the host because setup itself connects to MCP and sends keys.
  try {
    if (disabled) await execute()
    else await host(paths.get(task.id).setupKeys, execute)
  } catch (error) {
    if (disabled || !evidence) throw error // Setup failed before the model received the task.
    evidence.hostError = error.name
    row.status = 'error'
    for (const metrics of row.turns) metrics.keys = null
  }
  for (const [i, turn] of evidence.turns.entries()) {
    const { ms, keys } = row.turns[i]
    turn.metrics = summarizeEvents(turn.events, { elapsedMs: ms, keys: keys?.length ?? null })
  }
  const total = summarizeEvents(evidence.turns.flatMap(t => t.events))
  row.calls = total.requests
  row.tools = total.tools
  row.inTok = total.inputTokens
  row.outTok = total.outputTokens
  return evidence
}

function save(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

// Use a fresh directory per run and replace the review sheet after each case so failures retain completed trials.
export async function runBatch({ suite, repeats, version, env, ids, provider, root, source = 'simulated', ...options }) {
  if (!['real', 'simulated'].includes(source) || (source === 'real' && isTrialProvider(provider.name))) {
    throw Error('Model source mismatch')
  }
  if (suiteSpec(suite).lane !== 'rom') throw Error('The fault suite requires simulated replay')
  const { plan, lock, rows, cases, language } = planFor({ suite, repeats, version, env })
  // A caller may reuse its array between asynchronous runs. Keep the exact
  // subset recorded in run.json for the lifetime of this batch.
  const selected = new Set(ids)
  if (selected.size !== ids.length || ids.some(id => !rows.some(row => row.id === id))) {
    throw Error('Selected case IDs are duplicated or outside this suite')
  }
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const dir = mkdtempSync(join(root, 'run-'))
  const disabled = deviceDisabled(options.agentOptions)
  // Store plans without device readback separately so they cannot enter the ROM pass-rate denominator.
  const output = join(dir, disabled ? 'planning.json' : 'review.json')
  const review = disabled ? { plan, lock, planning: rows } : { plan, lock, rows }
  console.log('Local review record', output)
  save(join(dir, 'run.json'), { plan, lock, language, source, provider: provider.name, model: provider.model, ids: [...selected],
    entry: 'runAssistant', deviceAccess: disabled ? 'disabled' : 'enabled',
    device: deviceFor(disabled, options.host) })
  save(output, review)
  let failed = 0
  for (const row of rows) {
    if (selected.size && !selected.has(row.id)) continue
    // Setup sends keys. Leave the next case unrun when the budget cannot cover a single request.
    provider.checkBudget?.()
    const task = cases.get(row.id)
    // Reuse the same frozen prompts for the model and reviewer throughout the batch.
    const evidence = await runTrial(task, row, provider, { ...options, source }, { card: task, language, lock })
    save(join(dir, row.evidence + '.json'), evidence)
    save(output + '.tmp', review)
    renameSync(output + '.tmp', output)
    if (disabled) console.log(row.id, row.rep, row.status, 'Planning only. No device actions.')
    else console.log(row.id, row.rep, row.status, 'reference keypresses', task.ref.flat().length,
      'actual per turn', row.turns.map(t => t.keys?.length ?? 'unknown').join('/'), 'awaiting independent review')
    if (row.status !== 'done') failed++
    const last = evidence.turns.at(-1)
    if (last.error === 'budget') return { output, failed, stopped: 'budget' }
    if (evidence.hostError || last.captureError || last.traceError ||
        (row.status === 'error' && last.error !== 'iterations')) break
  }
  return { output, failed }
}

const usage = `pnpm --dir tools eval:agent --live [--no-device] <suite> <repeats> <version> <environment> openai|claude|deepseek <model> [case-id ...]
Suites: quick, dev, holdout, mixed, full. Append -en for English. Both fault suites are simulation-only.`
async function main(args) {
  if (!args.length || args[0] === '--help') return console.log(usage)
  const disabled = args.includes('--no-device')
  const [flag, suite, n, version, env, name, model, ...ids] = args.filter(arg => arg !== '--no-device')
  const credentials = { openai: 'OPENAI_API_KEY', claude: 'ANTHROPIC_API_KEY', deepseek: 'DEEPSEEK_API_KEY' }
  if (flag !== '--live' || !Object.hasOwn(credentials, name) || !model?.trim() || suiteSpec(suite).lane !== 'rom') {
    throw Error(usage)
  }
  const apiKey = process.env[credentials[name]]
  if (!apiKey) throw Error('Missing ' + credentials[name])
  const { createProvider } = await import('../packages/mac50g-agent/dist/src/providers/factory.js')
  const provider = createProvider(name, { apiKey, model })
  const root = fileURLToPath(new URL('runs/', import.meta.url))
  if (!disabled) execFileSync('pnpm', ['run', 'eval:prepare-host'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: 'inherit',
  })
  const batch = await runBatch({ suite, repeats: Number(n), version, env, ids, provider, root, source: 'real',
    agentOptions: { deviceAccess: disabled ? 'disabled' : 'enabled' } })
  if (batch.failed) process.exitCode = 1
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error('Evaluation interrupted', error.message)
    process.exitCode = 1
  })
}
