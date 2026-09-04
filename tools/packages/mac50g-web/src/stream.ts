import type { RunPayload, StreamEvent } from './types'

// 向后端 /api/run 发起 SSE 流式请求，逐事件回调 onEvent。失败时抛错。
export async function streamRun(
  payload: RunPayload,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const resp = await fetch('/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })

  if (!resp.ok) {
    let message = `HTTP ${resp.status}`
    try {
      const data = (await resp.json()) as { error?: string }
      message = data.error || message
    }
    catch {
      // 保留 HTTP 状态描述
    }
    throw new Error(message)
  }

  if (!resp.body) {
    throw new Error('响应没有可读流')
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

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
      try {
        onEvent(JSON.parse(json) as StreamEvent)
      }
      catch {
        // 忽略无法解析的事件
      }
    }
  }
}
