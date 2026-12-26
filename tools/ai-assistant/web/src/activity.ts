import type { ActivityEntry, ChatMessage, Evidence, HistorySelection, RunPayload, StreamEvent } from './types.js'
import { buildToolRecord, sequenceStatus, validReadback } from './tool-summary.js'

// 仅连续的思考增量合并；工具调用和模型轮次边界封存旧条目。
export function finishActivity(entries: ActivityEntry[]): void {
  const last = entries.at(-1)
  if (last?.type === 'reasoning') last.streaming = false
}

export function finishRun(entries: ActivityEntry[]): void {
  finishActivity(entries)
  // 状态变化只封存思考。只有整条 SSE 流结束后才判断工具是否丢失回执。
  for (const entry of entries) {
    if (entry.type !== 'tool' || entry.tool.status !== 'running') continue
    if (entry.tool.name === 'execute_sequence') entry.tool.status = 'unknown'
    if (entry.tool.name === 'read_calculator' || entry.tool.name === 'read_recap') entry.tool.status = 'error'
  }
}

export function evidenceLabel(evidence: Evidence) {
  // 绿色对勾只表示设备执行已核验。原题是否完成由模型另行判断。
  switch (evidence.status) {
    case 'awaiting_confirmation': return 'awaitingConfirmation'
    case 'rejected': return 'taskRejected'
    case 'partial': return 'partial'
    case 'unknown': return 'sequenceUnknown'
    case 'pending': return 'waitingForDevice'
    case 'failed': return 'executionFailed'
    case 'insufficient': return 'insufficientEvidence'
    case 'mismatch': return 'mismatch'
    case 'readback': return 'unchecked'
  }
  if (evidence.mismatch) return 'mismatch'
  if (evidence.verified) return 'verified'
  return evidence.readBack ? 'unchecked' : 'unavailable'
}

export function projectEvidence(result: Evidence): Evidence {
  const { status, displayText, stack, verified, readBack, mismatch, completion, checks } = result
  const device = { status, displayText, stack, verified, readBack, mismatch }
  // 两次事件使用同一组公开字段。旧流没有模型结论，不能从设备状态补造。
  if (completion !== 'complete' && completion !== 'partial' && completion !== 'uncertain') return device
  const projected: Evidence = { ...device, completion }
  if (Array.isArray(checks)) {
    projected.checks = checks.flatMap(row => {
      if (!row || typeof row.requirement !== 'string' || typeof row.finding !== 'string'
        || !['met', 'missing', 'uncertain'].includes(row.status) || !Array.isArray(row.evidence)
        || !row.evidence.every(ref => typeof ref === 'string')) return []
      const { requirement, status, evidence, finding } = row
      return [{ requirement, status, evidence, finding }]
    })
  }
  return projected
}

export function completeMessage(message: ChatMessage, result: Extract<StreamEvent, { type: 'done' }>['result']): void {
  finishActivity(message.activity)
  if (!message.text && result.answer)
    applyActivityEvent(message.activity, { type: 'answer_delta', text: result.answer })
  message.text = message.text || result.answer

  // 追问、复盘等本地答复没有设备核验环节。保留问题供下一轮使用，不能凭空补一张读回失败卡。
  const { status, displayText, stack, verified, readBack, mismatch } = result
  if (!status && !verified && !mismatch && !readBack && displayText === undefined && !stack && !result.keys.length) {
    if (result.toolCallCount === 0) return
    // resolve_turn 会计入总调用数，手册检索又单独记账。应核对实际卡片，只有复盘时才省略设备结果。
    const calls = message.activity.flatMap(e => e.type === 'tool' && e.tool.name !== 'search_hp50g_manual' ? [e.tool] : [])
    if (calls.length === 1 && calls[0].name === 'read_recap' && calls[0].status === 'done') return
  }
  message.evidence = projectEvidence(result)
}

export function applyActivityEvent(entries: ActivityEntry[], event: StreamEvent): void {
  if (event.type === 'reasoning_delta') {
    if (!event.text) return
    const last = entries.at(-1)
    if (last?.type === 'reasoning' && last.streaming) {
      last.text += event.text
    }
    else {
      entries.push({ id: `reasoning-${entries.length}`, type: 'reasoning', text: event.text, streaming: true })
    }
  }
  else if (event.type === 'answer_delta') {
    if (!event.text) return
    finishActivity(entries)
    const last = entries.at(-1)
    if (last?.type === 'answer') last.text += event.text
    else entries.push({ id: `answer-${entries.length}`, type: 'answer', text: event.text })
  }
  else if (event.type === 'tool_start') {
    finishActivity(entries)
    entries.push({ id: `tool-${entries.length}`, type: 'tool', tool: buildToolRecord(event.id, event.name, 'running') })
  }
  else if (event.type === 'tool_result') {
    // 部分供应商会在下一轮重新使用调用编号。已封存的结果不能被后续同号调用覆盖。
    const entry = entries.find(e => e.type === 'tool' && e.tool.id === event.id
      && e.tool.name === event.name && e.tool.status === 'running')
    if (entry?.type !== 'tool') return
    if (event.name === 'read_recap') {
      // 复盘正文归最终答复。卡片只接受是否有记录，不缓存内部状态、凭据或原始错误。
      const r = event.result
      if (!event.error && r && typeof r === 'object' && 'available' in r && typeof r.available === 'boolean') {
        entry.tool.result = { available: r.available }
        entry.tool.status = 'done'
      }
      else entry.tool.status = 'error'
      return
    }
    if (event.name === 'execute_sequence') entry.tool.status = sequenceStatus(event.result, event.error)
    else if (event.name === 'read_calculator' && !validReadback(event.result)) entry.tool.status = 'error'
    else entry.tool.status = event.error ? 'error' : 'done'
    entry.tool.error = event.error
    entry.tool.result = event.result
  }
}

function historyStatus(message: ChatMessage): HistorySelection['status'] {
  if (message.error) return 'error'
  if (message.stopped) return 'stopped'
  return message.text.trim() ? 'kept' : 'empty'
}

// 只把已完成的答复带入后续对话。工具循环内的原始思考和签名由服务端按协议回放。
export function modelHistory(messages: ChatMessage[]): RunPayload['history'] {
  return messages.filter(m => historyStatus(m) === 'kept').map(message => ({
    role: message.role,
    content: message.text.trim(),
  }))
}

export function requestHistory(messages: ChatMessage[], debugLink: boolean):
  Pick<RunPayload, 'history' | 'debugLink' | 'historySelection'> {
  const history = modelHistory(messages)
  if (!debugLink) return { history }

  // 只报告最近 64 条的原位置、长度和筛选原因，不补传被排除的正文、思考或工具数据。
  const start = Math.max(0, messages.length - 64)
  const historySelection = messages.slice(start).map((message, offset) => ({
    index: start + offset, role: message.role, status: historyStatus(message), chars: message.text.length,
  }))
  return { history, debugLink, historySelection }
}
