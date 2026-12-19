import type { ProviderName, RunPayload, StreamEvent } from './types.js'
import type { Language } from './i18n.js'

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
