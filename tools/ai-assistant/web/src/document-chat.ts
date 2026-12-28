import { clientHeaders } from './stream.js'
import type { ChatMessage } from './types.js'

export function destination(provider: string, baseURL = ''): string {
  let address = baseURL.trim()
  if (address) {
    try {
      const url = new URL(address)
      // Match the host's privacy boundary without copying credentials or query strings into history.
      address = (url.origin + url.pathname).replace(/\/+$/, '')
    }
    catch { address = '' }
  }
  return JSON.stringify([provider, address])
}

export async function loadDocumentChat(signal?: AbortSignal) {
  const response = await fetch('/api/conversation', {
    method: 'GET', cache: 'no-store', redirect: 'error', headers: clientHeaders(), signal,
  })
  // A standalone page or older sidecar may not have document storage.
  if (response.status === 404 || response.headers.get('content-type')?.includes('text/html')) return
  if (!response.ok) throw new Error('Cannot load the document conversation.')
  const body = await response.json()
  if (!body?.conversationId) return
  if (typeof body.conversationId !== 'string' || !Array.isArray(body.history)) throw new Error('Invalid document conversation.')
  const messages: ChatMessage[] = []
  for (const row of body.history) {
    if ((row?.role !== 'user' && row?.role !== 'assistant') || typeof row.content !== 'string') continue
    // Import text only. Never turn an old approval, progress event or tool receipt into a live control.
    messages.push({ id: 'history-' + messages.length, role: row.role, text: row.content, activity: [] })
  }
  const previous = typeof body.provider === 'string' && (body.baseURL == null || typeof body.baseURL === 'string')
    ? destination(body.provider, body.baseURL ?? '') : undefined
  return { conversationId: body.conversationId as string, messages, previous }
}
