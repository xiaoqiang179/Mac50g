// Simulate the model and MCP endpoints. Use the workspace build for execution, tool wrapping, readback, cancellation, and verification.
import assert from 'node:assert/strict'
import { deviceDisabled } from '../../packages/mac50g-agent/dist/src/agent.js'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { RunStopped } from '../../packages/mac50g-agent/dist/src/abort.js'
import { auditedClient, evaluationLog, summarizeEvents } from '../metrics.mjs'

export const tool = (name, args = {}) => ({ name, arguments: args })
export class InjectedFault extends Error {}

// Capture only this turn's calls. After a lost receipt, the simulated device may have advanced. Its next frame cannot prove key acceptance.
function sequenceReport(events, result, missingCall) {
  const batches = events.filter(e => e.mcp === 'press_keys')
  return {
    verified: result?.verified === true,
    completion: result?.completion,
    status: result?.status ?? result?.stopped ?? null,
    submitted: batches.map(e => e.request.keys),
    accepted: batches.map(e => e.result?.accepted ?? null),
    modelFaults: [
      ...events.filter(e => e.modelResult && e.failed).map(e => e.truncated ? 'truncated' : 'request_failed'),
      ...(missingCall ? ['missing_call'] : []),
    ],
    deviceFaults: events.filter(e => e.mcp && !e.ok).map(e => e.mcp),
  }
}

// Each scripted step can use only the last tool response visible to the model. Keep grading labels and simulator state private.
export async function replay(h, intent, steps, {
  history, signal, maxIterations = steps.length, deviceAccess, sequenceTrial, checkpoint,
} = {}) {
  assert.ok(sequenceTrial && checkpoint, 'Sequence replay requires the shared entry point, a task revision, and a local session')
  const disabled = deviceDisabled({ deviceAccess })
  const events = []
  const mcp = disabled ? undefined : auditedClient(h.mcp, events)
  let round = 0, result, missingCall = false
  const provider = {
    name: 'offline',
    async complete({ messages, tools, callbacks }) {
      const allowed = ['ask_user', 'pause_request', 'read_calculator', 'execute_sequence', 'finish_task']
      assert.ok(tools.every(t => allowed.includes(t.name)), 'Unauthorized tool in sequence replay')
      const step = steps[round++]
      assert.ok(step, 'Replay script exhausted')
      const last = messages.at(-1)
      const content = last.role === 'tool_result' ? last.content : ''
      const text = Array.isArray(content) ? content.find(c => c.type === 'text')?.text ?? '' : content
      const input = text.startsWith('{') ? JSON.parse(text) : { error: text }
      const output = typeof step === 'function' ? await step(input, callbacks) : step
      if (typeof output === 'string') {
        missingCall = true
        return { kind: 'final', text: output }
      }
      const calls = [output].flat().map((call, i) => {
        assert.ok(tools.some(t => t.name === call.name), 'Tool unavailable ' + call.name)
        return { ...call, id: round + '-' + i }
      })
      return { kind: 'tool_calls', calls }
    },
  }
  const params = {
    intent, history, provider, signal, log: evaluationLog(events), onEvent: event => h.events.push(event),
    options: { maxIterations, deviceAccess },
  }
  const started = performance.now()
  try {
    result = await runAssistant({ ...params, sequenceTrial, checkpoint, openCalculator: async () => {
      assert.ok(!disabled, 'Cannot open a client while device access is disabled')
      return mcp
    } })
    assert.equal(typeof result.verified, 'boolean')
    assert.equal(typeof result.answer, 'string')
    return result
  } catch (error) {
    if (error instanceof RunStopped && (error.reason === 'cancelled' && signal?.aborted ||
        error.reason === 'iterations' && maxIterations < steps.length)) {
      result = { stopped: error.reason, keys: error.keys }
      return result
    }
    throw error
  } finally {
    // Preserve per-turn metrics across turns and fault stops. Simulated MCP acceptance counts cannot stand in for physical key events.
    h.metrics ??= []
    h.metrics.push({
      entry: 'runAssistant', source: 'simulated', device: disabled ? 'disabled' : 'mock',
      ...summarizeEvents(events, { elapsedMs: Math.ceil(performance.now() - started), keys: disabled ? 0 : null }),
      sequence: sequenceReport(events, result, missingCall),
    })
    if (h.errors.length) throw h.errors[0]
  }
}
