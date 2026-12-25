// 保留动作、执行响应与 Agent 自己取得的读回，不写锁凭据、系统提示和模型内部字段。
export function auditedClient(client, events) {
  return {
    listTools: signal => client.listTools(signal),
    async callTool(name, args, signal) {
      const started = performance.now()
      const event = { mcp: name }
      if (name === 'press_keys' || name === 'hold_key' || name === 'read_stack') {
        // 只保留评审需要的动作参数，宿主令牌与 ROM 会话标识不随评测结果落盘。
        const { token, sessionID, writeID, ...request } = args
        event.request = request
      }
      events.push(event)
      try {
        const result = await client.callTool(name, args, signal)
        if (['press_keys', 'hold_key', 'read_stack', 'read_display_text', 'read_printer'].includes(name)) {
          event.result = result
        } else if (name === 'read_display') {
          event.result = { text: result.text, pixelsBase64: result.pixelsBase64 }
        } else if (name === 'get_status') {
          const { cpuIdle, keyboardPending, stackDepth, inputLocked } = result
          event.result = { cpuIdle, keyboardPending, stackDepth, inputLocked }
        }
        event.ok = true
        return result
      } catch (error) {
        event.ok = false
        throw error
      } finally {
        event.durationMs = performance.now() - started
      }
    },
  }
}

const handbookIssues = new Set(['db_missing', 'db_incompatible', 'runtime_unavailable', 'vector_unavailable',
  'image_missing', 'image_invalid', 'image_budget', 'text_budget', 'no_hits', 'cancelled'])
const originalLookup = data => data.id === 'original-handbook' && data.name === 'search_hp50g_manual'

// 只摘取本机原文检索的可核对编号和用量。外置库的文件名、图像数据和错误详情不能随结果落盘。
function handbookEvidence(result) {
  const list = value => Array.isArray(value) ? value : []
  const blockId = value => typeof value === 'string' && /^[A-Z]\d{3,6}$/.test(value)
  const bytes = value => Number.isSafeInteger(value) && value >= 0 ? value : null
  const blocks = list(result.blocks).filter(b => blockId(b?.id) &&
    Number.isSafeInteger(b.startPage) && b.startPage > 0 && Number.isSafeInteger(b.endPage) && b.endPage >= b.startPage)
    .map(({ id, startPage, endPage }) => ({ id, startPage, endPage }))
  const figures = list(result.figures).filter(f => typeof f?.imageId === 'string' && /^[a-f0-9]{64}$/.test(f.imageId) &&
    (f.issue === undefined || handbookIssues.has(f.issue)))
    .map(({ imageId, blocks, issue }) => ({ imageId, blocks: list(blocks).filter(blockId), ...(issue && { issue }) }))
  return {
    format: result.format, model: result.model === 'Qwen3-VL-Embedding-2B-8bit (MLX)' ? result.model : null,
    mode: ['vector', 'text', 'none'].includes(result.mode) ? result.mode : null,
    issues: list(result.issues).filter(issue => handbookIssues.has(issue)),
    hits: list(result.hits).filter(blockId), blocks, figures,
    textBytes: bytes(result.textBytes), imageBytes: bytes(result.imageBytes),
  }
}

// 仅摘取计数、用量和计时依据。错误正文、供应商报文、思考过程不进入评测文件。
export function evaluationLog(events) {
  return {
    write(type, data) {
      if (type === 'model_request') events.push({ model: data.phase })
      if (type === 'model_error' && data.blocked === 'budget') {
        // 模型串行请求，锁内拒发时将刚登记的请求改记为预算拦截，保留此前已结算的用量。
        const pending = events.at(-1)
        if (pending?.model === data.phase) events[events.length - 1] = { blocked: 'budget', phase: data.phase }
        return
      }
      if (type === 'model_response' || type === 'model_error') {
        const { responded, truncated, recovery, transportRetries, usage } = data.modelMetrics
        events.push({ modelResult: data.phase, failed: type === 'model_error', durationMs: data.durationMs,
          responded, truncated, recovery, transportRetries, usage })
      }
      if (type === 'evidence') events.push({ verdict: data.status })
      if (type === 'tool_start') events.push({ tool: data.name, ...(!originalLookup(data) && { args: data.args }) })
      if (type === 'tool_result') {
        const event = { [data.error ? 'toolError' : 'toolResult']: data.name, durationMs: data.durationMs }
        if (originalLookup(data) && data.result?.format === 'original-v1') event.handbook = handbookEvidence(data.result)
        events.push(event)
      }
    },
  }
}

const count = (items, field) => items.filter(e => e[field]).length
const sum = (items, field) => items.every(e => Number.isFinite(e[field]) && e[field] >= 0)
  ? items.reduce((acc, e) => acc + e[field], 0) : null

function modelUsage(models, complete) {
  // 只汇总 SDK 已确认的正文与推理分项，旧证据缺项时保留未知。
  const usage = models.map(e => e.usage ?? {})
  const tokens = field => complete && usage.length ? sum(usage, field) : null
  return {
    inputTokens: tokens('inputTokens'), cachedInputTokens: tokens('cachedInputTokens'),
    outputTokens: tokens('outputTokens'), reasoningTokens: tokens('reasoningTokens'), textTokens: tokens('textTokens'),
    truncated: complete ? count(models, 'truncated') : null,
  }
}

export function summarizeEvents(events, { elapsedMs = null, keys = null } = {}) {
  const requests = count(events, 'model')
  const models = events.filter(e => e.modelResult)
  const calls = events.filter(e => e.mcp)
  const tools = events.filter(e => e.toolResult || e.toolError)
  const inputs = calls.filter(e => e.mcp === 'press_keys' || (e.mcp === 'hold_key' && e.request?.down))
  const accepted = inputs.map(e => ({
    count: e.mcp === 'press_keys'
      ? Array.isArray(e.result?.accepted) ? e.result.accepted.length : null
      : e.result?.accepted === true ? 1 : null,
  }))
  // 有请求未结算或用量缺项时，不把部分费用误报为全量。模型、工具和 MCP 时间有嵌套。
  const complete = models.length === requests && models.every(e => typeof e.responded === 'boolean')
  const phases = Object.fromEntries([...new Set(events.filter(e => e.model).map(e => e.model))].map(phase => {
    const replies = models.filter(e => e.modelResult === phase)
    const sent = events.filter(e => e.model === phase).length
    const settled = replies.length === sent && replies.every(e => typeof e.responded === 'boolean')
    return [phase, { requests: sent, responses: settled ? count(replies, 'responded') : null,
      ms: replies.length === sent ? sum(replies, 'durationMs') : null, ...modelUsage(replies, settled) }]
  }))
  return {
    requests, responses: complete ? count(models, 'responded') : null,
    ...modelUsage(models, complete), recoveries: complete ? count(models, 'recovery') : null,
    transportRetries: complete ? sum(models, 'transportRetries') : null,
    tools: count(events, 'tool'), mcpCalls: calls.length, acceptedKeys: sum(accepted, 'count'), keys,
    phases, elapsedMs, modelMs: complete ? sum(models, 'durationMs') : null, mcpMs: sum(calls, 'durationMs'),
    toolMs: tools.length === count(events, 'tool') ? sum(tools, 'durationMs') : null,
    retrievalMs: sum(tools.filter(e => (e.toolResult ?? e.toolError) === 'search_hp50g_manual'), 'durationMs'),
  }
}
