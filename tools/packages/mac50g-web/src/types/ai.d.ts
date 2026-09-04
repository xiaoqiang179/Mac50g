// 最小 ai 类型垫片：ai-elements-vue 组件仅以 `import type` 引用这些类型，
// 本 POC 不接入 Vercel AI SDK 运行时，故用环境模块声明满足类型解析。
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
