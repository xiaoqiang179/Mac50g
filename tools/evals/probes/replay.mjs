// 模拟模型与 MCP 两端。执行、工具封装、读回、取消和验证均走工作区构建。
import assert from 'node:assert/strict'
import { HP50G_KEYS } from '../../packages/shared/dist/src/types.js'
import { deviceDisabled, runAgent } from '../../packages/mac50g-agent/dist/src/agent.js'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { RunStopped } from '../../packages/mac50g-agent/dist/src/abort.js'
import { interpretation } from '../../packages/mac50g-agent/dist/test/interpret-fixture.js'
import { auditedClient, evaluationLog, summarizeEvents } from '../metrics.mjs'

export const tool = (name, args = {}) => ({ name, arguments: args })
export const press = keys => tool('press_keys', { keys: keys.split(' ') })
export const read = level => tool('read_stack', { level })
export class InjectedFault extends Error {}

const menu = 'F1: EDIT  F2: VIEW  F3: STACK  F4: RCL  F5: PURGE  F6: CLEAR'

// 栈按底到顶排列。只允许脚本定义过的状态转移。异常即使被 Agent 回喂，也须使测试失败。
export function host(before, onKeys, hooks = {}) {
  const stack = [...before], writes = [], errors = [], events = []
  const methods = {
    get_capabilities: () => ({ keys: HP50G_KEYS }),
    cancel: () => ({ ok: true }),
    get_status: () => ({ shutdown: false, cpuIdle: true, keyboardPending: false, stackDepth: stack.length }),
    read_display_text: () => ({ available: true, text: [
      'RAD DEC RPN R=', ...stack.map((x, i) => (stack.length - i) + ': ' + x), hooks.menu ?? menu,
    ].join('\n') }),
    read_stack({ level }) {
      assert.ok(Number.isInteger(level) && level > 0, '栈层号无效')
      const x = stack.at(-level)
      if (x === undefined) return { available: false }
      return /^[A-Z]/.test(x) ? { available: true, objectType: 'algebraic', formula: x }
        : { available: true, objectType: x.startsWith('[') ? 'matrix' : 'integer', text: x }
    },
    press_keys({ keys }) {
      const request = keys.join(' ')
      writes.push(request)
      assert.ok(Object.hasOwn(onKeys, request), '未定义的按键 ' + request)
      return onKeys[request](stack) ?? { accepted: keys }
    },
  }
  const names = [...new Set([...Object.keys(methods), ...Object.keys(hooks)])].filter(k => k !== 'menu')
  const mcp = {
    listTools: async () => names.map(name => ({ name })),
    async callTool(name, args) {
      try {
        if (name === 'hold_key') writes.push(args.key + (args.down ? '↓' : '↑'))
        return (hooks[name] ?? methods[name])(args, stack, methods)
      } catch (error) {
        if (!(error instanceof InjectedFault)) errors.push(error)
        throw error
      }
    },
  }
  return { stack, writes, errors, events, mcp, metrics: [] }
}

// 脚本每步只能使用模型实际收到的上一条工具响应，不能访问判题标签或模拟机内部状态。
export async function replay(h, intent, steps, {
  entry = 'runAgent', history, signal, maxIterations = steps.length, deviceAccess,
} = {}) {
  // 取消信号只控制中止。是否包含路由、规划与锁管理由评测用例显式选择。
  assert.ok(entry === 'runAgent' || entry === 'runAssistant', '未知回放入口')
  const disabled = deviceDisabled({ deviceAccess })
  const events = []
  const mcp = disabled ? undefined : auditedClient(h.mcp, events)
  let round = 0
  const provider = {
    name: 'offline',
    async complete({ messages, tools }) {
      if (tools.length === 1 && tools[0].name === 'interpret_request') return interpretation(intent)
      const step = steps[round++]
      assert.ok(step, '超出回放脚本')
      const last = messages.at(-1)
      const text = last.role === 'tool_result' ? last.content : ''
      const input = text.startsWith('{') ? JSON.parse(text) : { error: text }
      const output = typeof step === 'function' ? step(input) : step
      if (typeof output === 'string') return { kind: 'final', text: output }
      const calls = [output].flat().map((call, i) => {
        assert.ok(tools.some(t => t.name === call.name), '未提供工具 ' + call.name)
        return { ...call, id: round + '-' + i }
      })
      return { kind: 'tool_calls', calls }
    },
  }
  const params = {
    intent, history, provider, signal, log: evaluationLog(events), onEvent: event => h.events.push(event),
    options: { autoPrepare: true, settleMs: 0, maxIterations, verificationRetries: 0, deviceAccess },
  }
  const started = performance.now()
  try {
    const result = entry === 'runAssistant'
      ? await runAssistant({ ...params, openCalculator: async () => mcp,
        lookupManual: async () => ({ mode: 'keyword', results: [] }) })
      : await runAgent({ ...params, mcp })
    assert.equal(typeof result.verified, 'boolean')
    assert.equal(typeof result.answer, 'string')
    return result
  } catch (error) {
    if (error instanceof RunStopped && (error.reason === 'cancelled' && signal?.aborted ||
        error.reason === 'iterations' && maxIterations < steps.length)) {
      return { stopped: error.reason, keys: error.keys }
    }
    throw error
  } finally {
    // 跨轮和故障中止都保留各轮指标。模拟 MCP 的接收数不能冒充物理按键记录。
    h.metrics ??= []
    h.metrics.push({
      entry, source: 'simulated', device: disabled ? 'disabled' : 'mock',
      ...summarizeEvents(events, { elapsedMs: Math.ceil(performance.now() - started), keys: disabled ? 0 : null }),
    })
    if (h.errors.length) throw h.errors[0]
  }
}
