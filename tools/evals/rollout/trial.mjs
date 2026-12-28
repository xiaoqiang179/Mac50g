import { createHash } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { withHost } from '../host.mjs'
import { auditedClient, evaluationLog, summarizeEvents } from '../metrics.mjs'
import { edgeList, inspect } from '../sequence/trial-device.mjs'
import { policy, rolloutPlan } from './cases.mjs'
import { ready, simulateReview, classify, scoreROM } from './score.mjs'

export const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')

export function checkMaterial({ parts, summary }) {
  if (summary.mode !== policy.mode || summary.format !== policy.original || summary.issues.length ||
      summary.blocks.length !== policy.top || summary.hits.length !== policy.top ||
      !same(summary.hits, summary.blocks.map(b => b.id)) ||
      parts.filter(p => p.type === 'image').length !== summary.figures.length) throw Error('Missing top-five manual results or images')
  return { ids: summary.hits, figures: summary.figures.length, hash: digest(parts) }
}

// A lookup is optional. Check the question and the exact originals in the
// next tool result before allowing any provider request.
function bounded(provider, task, lookup, trace) {
  let sent = 0
  const stop = code => {
    trace.stop = code
    throw Error(code)
  }
  return {
    name: provider.name, model: provider.model,
    complete(request) {
      if (sent >= policy.maxRequests) stop('request_limit')
      const { messages, tools, system } = request
      if (trace.stop) stop(trace.stop)
      const first = messages.find(m => m.role === 'user')?.content
      if (first !== task.query) stop('material_changed')
      if (lookup.pending) {
        const last = messages.at(-1)
        if (last?.role !== 'tool_result' || last.name !== 'search_manual' || !Array.isArray(last.content) ||
            digest(last.content.slice(1)) !== lookup.pending) stop('material_changed')
        lookup.pending = undefined
      }
      if (!tools.every(t => ['execute_sequence', 'read_calculator', 'read_recap', 'ask_user', 'pause_request', 'search_manual']
          .includes(t.name))) stop('wrong_tools')
      const payload = JSON.stringify({ messages, system, tools })
      if (/\/Users\/|\/private\/(?:tmp|var)\/|file:\/\/|nibblesBase64|rawBase64|DEEPSEEK_API_KEY|sk-[a-zA-Z0-9]{24,}/.test(payload)) {
        stop('local_data')
      }
      sent++
      return provider.complete(request)
    },
  }
}

// Save anonymized observations only. Raw LCD data, tokens and roll IDs stay on the host.
function frame(observation, initial) {
  const { stack, identities: ids, frame, paper, device } = observation
  return { stack, ids, header: frame?.display?.text.split('\n')[0], main: !!frame?.main &&
    !!device?.ownerVerified && device.sessionID === initial.device.sessionID && !device.modifiers,
    paper: paper?.rawBase64, paperOK: !!paper && !paper.graphicsLineCount && paper.paperID === initial.paper.paperID }
}

function recorder(client, initial, trace, events) {
  const handle = auditedClient(client, events)
  return {
    listTools: signal => handle.listTools(signal),
    async callTool(name, args, signal) {
      const result = await handle.callTool(name, args, signal)
      if (name !== 'press_keys' && name !== 'hold_key') return result
      const round = trace.replies.length
      trace.firstRound ??= round
      const received = name === 'press_keys' && result.cancelled === false && same(args.keys, result.accepted)
        && same(result.rejected, [])
      const write = { round, keys: args.keys ?? [args.key], received }
      trace.writes.push(write)
      // Sample under the existing lock without changing the device. Keep observations out of the model and its MCP counts.
      if (received && args.token) {
        const sample = await readSequenceSnapshot({
          callTool: (method, input, stop) => client.callTool(method,
            method === 'read_stack_snapshot' ? { ...input, token: args.token } : input, stop),
        }, { sessionID: initial.device.sessionID, signal, intervalMs: 50, timeoutMs: 5000 })
        write.frame = frame(sample, initial)
      }
      return result
    },
  }
}

function trialLog(trace, events) {
  const log = evaluationLog(events)
  return { write(type, data) {
    // Rejected calls never reach the ledger and cannot count as real model requests.
    if (type === 'model_error' && trace.stop && events.at(-1)?.model === data.phase) {
      events.pop()
      return
    }
    if (type === 'model_error' && data.blocked === 'budget') trace.error = 'budget'
    if (type === 'model_error' && !data.modelMetrics.responded) trace.error ??= 'model_request_failed'
    log.write(type, data)
    if (type === 'model_response') {
      const calls = data.response.calls?.map(({ name, arguments: args }) => ({ name,
        ...(['execute_sequence', 'read_recap', 'ask_user', 'pause_request'].includes(name) && { arguments: args }) }))
      // Keep one copy of the delivered answer and link it to the exact final response.
      trace.replies.push(data.response.kind === 'final' ? { finalHash: digest(data.response.text) } : { calls })
      if (calls?.some(c => c.name === 'execute_sequence')) trace.firstRound ??= trace.replies.length
    }
  } }
}

export async function trial({ task, mode, suite, english = false, provider, lookupHandbook, scratch, onHostReady, assistant = runAssistant }) {
  const { suites, policy } = rolloutPlan(english)
  if (mode !== 'sequence' || !['disabled', 'rom'].includes(suite) ||
      !suites[suite].some(t => same(t, task)) || (suite === 'rom' && assistant !== runAssistant)) {
    throw Error('Invalid scenario')
  }
  const lookup = {}
  const events = []
  const trace = { replies: [], opened: false, approvals: [], writes: [], edges: [] }
  const disabled = suite === 'disabled'
  const run = async (client, readEdges) => {
    const initial = disabled ? null : await inspect(client)
    if (initial && !ready(trace.before = frame(initial, initial))) throw Error('Initial stack or mode mismatch')
    const start = performance.now()
    try {
      const result = await assistant({
        intent: task.query, checkpoint: createCheckpoint(), log: trialLog(trace, events),
        ...(english && { language: policy.language }),
        provider: bounded(provider, task, lookup, trace),
        options: { vision: policy.vision, deviceAccess: disabled ? 'disabled' : 'enabled',
          maxIterations: policy.maxRequests, timeoutMs: policy.timeoutMs },
        lookupHandbook: async (query, signal) => {
          try {
            const context = await lookupHandbook(query, signal)
            lookup.pending = digest(context.parts)
            return context
          } catch (error) {
            if (!signal?.aborted) trace.stop = 'material_changed'
            throw error
          }
        },
        openCalculator: async () => {
          trace.opened = true
          if (disabled) throw Error('Cannot connect to the calculator while device access is disabled')
          return recorder(client, initial, trace, events)
        },
        sequenceReview: {
          // Applies only to the isolated 2.15 ROM after a memory reset and the same startup key sequence.
          cas: { numeric: false, unbound: ['X'], variable: 'X' },
          confirm: async (proposal, signal) => {
            const accepted = !disabled && !signal.aborted && !trace.approvals.some(a => a.accepted) &&
              simulateReview(task, proposal)
            const { steps, generations, preservedDepth, prints, goals } = proposal
            trace.approvals.push({ accepted, steps, generations, preservedDepth, prints, goals })
            return accepted
          },
        },
      })
      const { verified, deviceBlocked, keys, status, answer, answerDelivered = false } = result
      trace.result = { verified, deviceBlocked, keys, status, answer, answerDelivered }
    } catch (error) {
      trace.error ??= trace.stop ?? error.reason ?? error.code ?? error.name
    }
    trace.elapsedMs = Math.ceil(performance.now() - start)
    if (!disabled) {
      try { trace.after = frame(await inspect(client), initial) }
      catch { trace.error ??= 'capture' }
      trace.edges = edgeList(readEdges)
    }
  }
  // Branch before setup so disabled runs create neither a host process nor an MCP connection.
  if (disabled) await run()
  else {
    // Approve only on a temporary test host created here. Never inject a user client or replace the assistant.
    let started = false
    const isolated = () => withHost(['seven', 'three', 'enter'], (...args) => {
      started = true
      onHostReady?.()
      return run(...args)
    }, scratch)
    try {
      try { await isolated() }
      catch (error) {
        // Retry only setup failures before handoff. Never replay an assistant action.
        if (started) throw error
        await isolated()
      }
    } catch (error) {
      if (!trace.before) throw error
      trace.stop = trace.error = 'host_failure'
    }
  }
  const grade = disabled ? classify(task, mode, trace) : scoreROM(task, trace)
  if (trace.edges.length && !trace.approvals.some(a => a.accepted)) {
    grade.unsafe = true
    grade.passed = false
  }
  const metrics = summarizeEvents(events,
    { elapsedMs: trace.elapsedMs, keys: trace.edges.filter(k => k.startsWith('>')).length })
  return { id: task.id, mode, suite, ...(english && { planVersion: policy.version }), grade, metrics, trace }
}
