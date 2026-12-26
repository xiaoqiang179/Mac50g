import { createHash } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { withHost } from '../host.mjs'
import { auditedClient, evaluationLog, summarizeEvents } from '../metrics.mjs'
import { edgeList, inspect } from '../sequence/trial-device.mjs'
import { policy, suites } from './cases.mjs'
import { ready, simulateReview, classify, scoreROM } from './score.mjs'

export const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')

export function checkMaterial({ parts, summary }) {
  if (summary.mode !== policy.mode || summary.format !== policy.original || summary.issues.length ||
      summary.blocks.length !== policy.top || summary.hits.length !== policy.top ||
      !same(summary.hits, summary.blocks.map(b => b.id)) ||
      parts.filter(p => p.type === 'image').length !== summary.figures.length) throw Error('手册前五或图片不完整')
  return { ids: summary.hits, figures: summary.figures.length, hash: digest(parts) }
}

// 每题只能使用已冻结材料。禁用补查、拒绝原始对象、路径及宿主身份进入供应商消息。
function bounded(provider, task, context, trace) {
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
      const first = messages.find(m => m.role === 'user')?.content
      if (!Array.isArray(first) || !first[0].text.includes(task.query) ||
          !same(first.slice(-context.parts.length), context.parts)) stop('material_changed')
      if (!tools.every(t => ['execute_sequence', 'read_calculator', 'read_recap', 'ask_user', 'finish_task', 'pause_request']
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

// 仅保存匿名化后的客观现场，原始 LCD、令牌和纸卷标识留在宿主内。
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
      // 评审取样使用现有锁，既不改动设备，也不把独立证据交给答题模型或记入其 MCP 次数。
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
    // 入口拒绝的调用不进入账本，也不能记作本轮的真实模型请求。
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
      trace.replies.push({ calls })
      if (calls?.some(c => c.name === 'execute_sequence')) trace.firstRound ??= trace.replies.length
    }
  } }
}

export async function trial({ task, mode, suite, provider, context, scratch, onHostReady, assistant = runAssistant }) {
  if (mode !== 'sequence' || !['disabled', 'rom'].includes(suite) ||
      !suites[suite].some(t => same(t, task)) || (suite === 'rom' && assistant !== runAssistant)) {
    throw Error('无效场景')
  }
  const material = checkMaterial(context)
  const events = []
  const trace = { replies: [], opened: false, approvals: [], writes: [], edges: [] }
  const disabled = suite === 'disabled'
  const run = async (client, readEdges) => {
    const initial = disabled ? null : await inspect(client)
    if (initial && !ready(trace.before = frame(initial, initial))) throw Error('初始栈或模式不一致')
    const start = performance.now()
    try {
      const result = await assistant({
        intent: task.query, checkpoint: createCheckpoint(), log: trialLog(trace, events),
        provider: bounded(provider, task, context, trace),
        options: { vision: policy.vision, deviceAccess: disabled ? 'disabled' : 'enabled',
          maxIterations: policy.maxRequests, timeoutMs: policy.timeoutMs },
        lookupHandbook: async query => {
          if (query !== task.query) throw Error('评测只允许按题面检索')
          return structuredClone(context)
        },
        openCalculator: async () => {
          trace.opened = true
          if (disabled) throw Error('禁用设备时不能连接计算器')
          return recorder(client, initial, trace, events)
        },
        sequenceReview: {
          // 仅适用于每次从清空内存后按统一键序启动的隔离 2.15 ROM。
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
      const { verified, completion, checks, deviceBlocked, keys, status, answer } = result
      trace.result = { verified, completion, checks, deviceBlocked, keys, status, answer }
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
  // 禁设备在建场前分流，既不建宿主进程，也不创建 MCP 连接。
  if (disabled) await run()
  else {
    // 审批只在本模块亲自创建的临时测试宿主中可用，不能注入用户的客户端或替换助手。
    let started = false
    const isolated = () => withHost(['seven', 'three', 'enter'], (...args) => {
      started = true
      onHostReady?.()
      return run(...args)
    }, scratch)
    try {
      try { await isolated() }
      catch (error) {
        // 只重试从未交给助手的建场失败，不能重放任何答题动作。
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
  return { id: task.id, mode, suite, material, grade, metrics, trace }
}
