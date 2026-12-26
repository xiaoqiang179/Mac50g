// 模拟模型与 MCP 两端。执行、工具封装、读回、取消和验证均走工作区构建。
import assert from 'node:assert/strict'
import { deviceDisabled } from '../../packages/mac50g-agent/dist/src/agent.js'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { RunStopped } from '../../packages/mac50g-agent/dist/src/abort.js'
import { auditedClient, evaluationLog, summarizeEvents } from '../metrics.mjs'

export const tool = (name, args = {}) => ({ name, arguments: args })
export class InjectedFault extends Error {}

// 只摘录本轮调用。回包丢失时模拟机可能已经走到了下一帧，不能用该帧伪造已收到的按键数。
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

// 脚本每步只能使用模型实际收到的上一条工具响应，不能访问判题标签或模拟机内部状态。
export async function replay(h, intent, steps, {
  history, signal, maxIterations = steps.length, deviceAccess, sequenceTrial, checkpoint,
} = {}) {
  assert.ok(sequenceTrial && checkpoint, '序列回放要求统一入口、任务版本及本机会话')
  const disabled = deviceDisabled({ deviceAccess })
  const events = []
  const mcp = disabled ? undefined : auditedClient(h.mcp, events)
  let round = 0, result, missingCall = false
  const provider = {
    name: 'offline',
    async complete({ messages, tools, callbacks }) {
      const allowed = ['ask_user', 'pause_request', 'read_calculator', 'execute_sequence', 'finish_task']
      assert.ok(tools.every(t => allowed.includes(t.name)), '序列回放出现未授权工具')
      const step = steps[round++]
      assert.ok(step, '超出回放脚本')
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
        assert.ok(tools.some(t => t.name === call.name), '未提供工具 ' + call.name)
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
      assert.ok(!disabled, '禁用设备时不得打开客户端')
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
    // 跨轮和故障中止都保留各轮指标。模拟 MCP 的接收数不能冒充物理按键记录。
    h.metrics ??= []
    h.metrics.push({
      entry: 'runAssistant', source: 'simulated', device: disabled ? 'disabled' : 'mock',
      ...summarizeEvents(events, { elapsedMs: Math.ceil(performance.now() - started), keys: disabled ? 0 : null }),
      sequence: sequenceReport(events, result, missingCall),
    })
    if (h.errors.length) throw h.errors[0]
  }
}
