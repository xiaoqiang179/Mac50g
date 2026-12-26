import type { Confirmation, ProviderName, RunPayload, StreamEvent } from './types.js'
import type { Language } from './i18n.js'

export type ApprovalMode = 'manual' | 'automatic'

function textRows(value: unknown, limit: number): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every(row => typeof row === 'string' && row.trim())
}

// 仅接受两种宿主确认。任何未知、混合或不完整的提案都不能落入旧版清栈按钮。
export function validConfirmation(value: unknown): value is Confirmation {
  if (!value || typeof value !== 'object') return false
  const event = value as Record<string, unknown>
  if (event.type !== 'confirmation' || typeof event.id !== 'string' || !event.id.trim()) return false
  const only = (...fields: string[]) => Object.keys(event).every(k => k === 'type' || k === 'id' || fields.includes(k))
  if (event.kind === 'sequence') {
    const { intent, operations, goals, prints, generations, preservedDepth, completedSteps } = event
    // 开机须在同一次审批中明示，不占用操作步数。旧提案省略该字段。
    if (!only('kind', 'intent', 'wake', 'operations', 'goals', 'prints', 'generations', 'preservedDepth', 'completedSteps')
        || ('wake' in event && event.wake !== true)
        || typeof intent !== 'string' || !intent.trim() || intent.length > 8000
        || !textRows(operations, 24) || operations.length === 0
        || !textRows(goals, 256) || !textRows(prints, operations.length)) return false
    // 补充步骤可能仅清理已打印的临时结果，原打印不计入本次新增份数。
    if (!('completedSteps' in event) && goals.length + prints.length === 0) return false
    // 补充操作需重新确认，沿用整题步数上限。此前已有输入，不能附带开机。
    if ('completedSteps' in event && ('wake' in event || typeof completedSteps !== 'number'
        || !Number.isSafeInteger(completedSteps) || completedSteps < 1 || completedSteps + operations.length > 24)) return false
    const rows = [...operations, ...goals, ...prints]
    // 只有旧流允许同时省略两项。新提案不能把缺失的生成清单或原栈深度当成零。
    if ('generations' in event || 'preservedDepth' in event || 'completedSteps' in event) {
      if (!textRows(generations, operations.length - prints.length)
          || typeof preservedDepth !== 'number' || !Number.isSafeInteger(preservedDepth)
          || preservedDepth < 0 || preservedDepth + goals.length > 256) return false
      rows.push(...generations)
    }
    return rows.join('\n').length <= 8192
  }
  const { depth, preview, expiresAt } = event
  return only('depth', 'preview', 'expiresAt') && typeof depth === 'number' && Number.isSafeInteger(depth)
    && depth > 0 && depth <= 64 && textRows(preview, 3) && preview.length === Math.min(depth, 3)
    && typeof expiresAt === 'number' && Number.isSafeInteger(expiresAt) && expiresAt > 0
}

// 宿主按一次性编号取回已封存的提案，不能把页面里的内容当成新的执行参数。
export async function sendConfirmation(id: string, decision: boolean | 'automatic', signal?: AbortSignal): Promise<void> {
  const response = await fetch('/api/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(decision === 'automatic' ? { id, approved: true, source: decision } : { id, approved: decision }),
    signal,
  }).catch(() => undefined)
  signal?.throwIfAborted()
  if (!response?.ok) throw Object.assign(new Error(), { code: 'invalidConfirmation' })
}

// 从后端拉取指定 provider 的可用模型 id 列表。
export async function fetchModels(params: {
  language: Language
  provider: ProviderName
  apiKey: string
  baseURL?: string
}): Promise<string[]> {
  const resp = await fetch('/api/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  })
  const data = (await resp.json().catch(() => ({}))) as { models?: string[]; error?: string; code?: string }
  if (!resp.ok) {
    throw Object.assign(new Error(data.error || `HTTP ${resp.status}`), { code: data.code })
  }
  return data.models ?? []
}

// 向后端 /api/run 发起 SSE 流式请求，逐事件回调 onEvent。失败时抛错。
export async function streamRun(
  payload: RunPayload,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
  approval?: { mode: ApprovalMode; signal: AbortSignal },
): Promise<void> {
  const resp = await fetch('/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })

  if (!resp.ok) {
    let code: string | undefined
    let message = `HTTP ${resp.status}`
    try {
      const data = (await resp.json()) as { error?: string; code?: string }
      code = data.code
      message = data.error || message
    }
    catch {
      // 保留 HTTP 状态描述
    }
    throw Object.assign(new Error(message), { code })
  }

  if (!resp.body) {
    throw Object.assign(new Error(), { code: 'noStream' })
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const confirmations = new Set<string>()
  let linked = false

  while (true) {
    const { done, value } = await reader.read()
    if (done)
      break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const line = part.trim()
      if (!line.startsWith('data:'))
        continue
      const json = line.slice(5).trim()
      if (!json)
        continue
      let event: StreamEvent
      try { event = JSON.parse(json) as StreamEvent }
      catch { continue }
      if (!event || typeof event !== 'object') continue
      if (event.type === 'run_started') {
        // 编号仅用于原生定位。迟到的重复编号不能覆盖原关联，异常记录也不能中断审批或执行。
        if (payload.debugLink !== true || linked || Object.keys(event).length !== 2 || typeof event.runId !== 'string'
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.runId)) continue
        linked = true
      }
      if (event.type === 'confirmation') {
        // 停止请求可能仍在路上。此后不再弹卡或答复，继续等宿主报告已执行的部分。
        if (approval?.signal.aborted) continue
        try {
          if (!validConfirmation(event) || confirmations.has(event.id)) {
            throw Object.assign(new Error(), { code: 'invalidConfirmation' })
          }
          confirmations.add(event.id)
          // 模式只取发送时的页面选择。逐份校验后答复一次性编号，清栈始终交给用户。
          if (approval?.mode === 'automatic' && event.kind === 'sequence') {
            signal?.throwIfAborted()
            await sendConfirmation(event.id, 'automatic', approval.signal)
            continue
          }
        }
        catch (error) {
          if (approval?.signal.aborted) continue
          // 回执丢失时可能已经开始发键。断开本轮，不能重试或再弹一张手动确认卡。
          await reader.cancel().catch(() => {})
          throw error
        }
      }
      onEvent(event)
    }
  }
}
