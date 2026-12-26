// ai-elements-vue imports these AI SDK types with import type only.
// This ambient declaration lets the web client resolve them without a runtime dependency.
declare module 'ai' {
  export interface UIMessage {
    id: string
    role: 'system' | 'user' | 'assistant' | 'data'
    parts: unknown[]
    createdAt?: Date
  }

  export type ChatStatus = 'submitted' | 'streaming' | 'ready' | 'error'

  export interface FileUIPart {
    type: 'file'
    mediaType: string
    url: string
    filename?: string
    data?: string
  }
}
