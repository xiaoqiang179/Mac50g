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
    if (entry.tool.name === 'read_calculator') entry.tool.status = 'error'
  }
}

export function evidenceLabel(evidence: Evidence) {
  // 不确定、部分完成与等待确认优先于旧版布尔值。仅核实任务后显示绿色对勾。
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

export function completeMessage(message: ChatMessage, result: Extract<StreamEvent, { type: 'done' }>['result']): void {
  finishActivity(message.activity)
  if (!message.text && result.answer)
    applyActivityEvent(message.activity, { type: 'answer_delta', text: result.answer })
  message.text = message.text || result.answer

  // 旧版追问、复盘等本地答复没有设备核验环节。保留问题供下一轮使用，不能凭空补一张读回失败卡。
  const { status, displayText, stack, verified, readBack, mismatch } = result
  if (!status && !verified && !mismatch && !readBack && displayText === undefined && !stack
    && result.keys.length === 0 && result.toolCallCount === 0) return
  message.evidence = { status, displayText, stack, verified, readBack, mismatch }
}

export function applyActivityEvent(entries: ActivityEntry[], event: StreamEvent): void {
  if (event.type === 'answer_reset') {
    // 撤回旧声明及其流式文本，保留可展开的工具证据。
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].type === 'answer') entries.splice(i, 1)
    }
  }
  else if (event.type === 'reasoning_delta') {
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
    entries.push({ id: `tool-${entries.length}`, type: 'tool', tool: buildToolRecord(event.id, event.name, event.args, 'running') })
  }
  else if (event.type === 'tool_result') {
    // 部分供应商会在下一轮重新使用调用编号。已封存的结果不能被后续同号调用覆盖。
    const entry = entries.find(e => e.type === 'tool' && e.tool.id === event.id
      && e.tool.name === event.name && e.tool.status === 'running')
    if (entry?.type !== 'tool') return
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
export function modelHistory(messages: ChatMessage[], source?: string): RunPayload['history'] {
  return messages.filter(m => historyStatus(m) === 'kept').map(message => {
    // 切换模型或自定义端点时，不能把旧模型的推理发给新服务。
    const reasoningContent = message.role === 'assistant' && source && source === message.reasoningSource
      ? message.activity.flatMap(entry => entry.type === 'reasoning' ? [entry.text] : []).join('\n').trim()
      : ''
    return {
      role: message.role,
      content: message.text.trim(),
      ...(reasoningContent ? { reasoningContent } : {}),
    }
  })
}

export function requestHistory(messages: ChatMessage[], source: string | undefined, debugLink: boolean):
  Pick<RunPayload, 'history' | 'debugLink' | 'historySelection'> {
  const history = modelHistory(messages, source)
  if (!debugLink) return { history }

  // 只报告最近 64 条的原位置、长度和筛选原因，不补传被排除的正文、思考或工具数据。
  const start = Math.max(0, messages.length - 64)
  const historySelection = messages.slice(start).map((message, offset) => ({
    index: start + offset, role: message.role, status: historyStatus(message), chars: message.text.length,
  }))
  return { history, debugLink, historySelection }
}
