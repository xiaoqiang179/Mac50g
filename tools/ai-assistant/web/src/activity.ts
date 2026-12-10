import type { ActivityEntry, StreamEvent } from './types.js'
import { buildToolRecord, toolDetail } from './tool-summary.js'

// 仅连续的思考增量合并；工具调用和模型轮次边界封存旧条目。
export function finishActivity(entries: ActivityEntry[]): void {
  const last = entries.at(-1)
  if (last?.type === 'reasoning') last.streaming = false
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
    entries.push({ id: `tool-${entries.length}`, type: 'tool', tool: buildToolRecord(event.id, event.name, event.args, 'running') })
  }
  else if (event.type === 'tool_result') {
    const entry = entries.find(e => e.type === 'tool' && e.tool.id === event.id)
    if (entry?.type !== 'tool') return
    entry.tool.status = event.error ? 'error' : 'done'
    entry.tool.detail = event.error || toolDetail(event.name, event.args, event.result)
  }
}
