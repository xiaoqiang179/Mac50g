import type { ActivityEntry, ChatMessage, RunPayload, StreamEvent } from './types.js'
import { buildToolRecord } from './tool-summary.js'

// 仅连续的思考增量合并；工具调用和模型轮次边界封存旧条目。
export function finishActivity(entries: ActivityEntry[]): void {
  const last = entries.at(-1)
  if (last?.type === 'reasoning') last.streaming = false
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
    const entry = entries.find(e => e.type === 'tool' && e.tool.id === event.id)
    if (entry?.type !== 'tool') return
    entry.tool.status = event.error ? 'error' : 'done'
    entry.tool.error = event.error
    entry.tool.result = event.result
  }
}

// 只把已完成的答复带入后续对话。工具循环内的原始思考和签名由服务端按协议回放。
export function modelHistory(messages: ChatMessage[], source?: string): RunPayload['history'] {
  return messages.filter(m => !m.error && !m.stopped && m.text.trim()).map(message => {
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
