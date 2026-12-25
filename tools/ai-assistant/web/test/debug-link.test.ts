import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modelHistory, requestHistory } from '../src/activity.js'
import { streamRun } from '../src/stream.js'
import type { ChatMessage, RunPayload, StreamEvent } from '../src/types.js'

const id = 'a83a18f8-f2f2-4d1a-8e6d-444da5df9b36'
const question: ChatMessage = { id: 'q', role: 'user', text: ' 2+2 ', activity: [] }
const answer: ChatMessage = { id: 'a', role: 'assistant', text: '4', activity: [], runId: id }

test('诊断记录与消息筛选一致，不补发被排除的正文、错误详情和调用编号', () => {
  const messages: ChatMessage[] = [
    question, answer, { ...answer, text: '   ' },
    { ...answer, text: '未发出', error: { message: '详细错误' } },
    { ...answer, text: '中途取消', stopped: { message: '已取消' } },
  ]
  const history = [{ role: 'user', content: '2+2' }, { role: 'assistant', content: '4' }]
  assert.deepEqual(modelHistory(messages), history)
  assert.deepEqual(requestHistory(messages, undefined, false), { history })
  assert.deepEqual(requestHistory(messages, undefined, true), {
    history, debugLink: true,
    historySelection: [
      { index: 0, role: 'user', status: 'kept', chars: 5 },
      { index: 1, role: 'assistant', status: 'kept', chars: 1 },
      { index: 2, role: 'assistant', status: 'empty', chars: 3 },
      { index: 3, role: 'assistant', status: 'error', chars: 3 },
      { index: 4, role: 'assistant', status: 'stopped', chars: 4 },
    ],
  })
})

test('只限制诊断条目数量，保留原索引并且不裁剪正常历史', () => {
  const messages = Array.from({ length: 100 }, () => question)
  const result = requestHistory(messages, undefined, true)
  assert.equal(result.history?.length, 100)
  assert.equal(result.historySelection?.length, 64)
  assert.equal(result.historySelection?.[0].index, 36)
  assert.equal(result.historySelection?.at(-1)?.index, 99)
})

test('仅原生流接收首个有效编号，异常编号和重复关联不阻断后续审批与失败反馈', async context => {
  const payload: RunPayload = { language: 'zh-Hans', intent: question.text, provider: 'deepseek', apiKey: 'test' }
  const link = { type: 'run_started', runId: id }
  const confirm = { type: 'confirmation', id: 'confirm', preview: ['3'], depth: 1, expiresAt: Date.now() + 10000 }
  const failed = { type: 'error', message: '测试错误' }
  const events = [
    { ...link, runId: null }, { ...link, runId: '../x.jsonl' }, { ...link, path: 'x.jsonl' },
    link, confirm, { ...link, runId: id.toUpperCase() }, failed,
  ]
  context.mock.method(globalThis, 'fetch', async () =>
    new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('')))
  for (const debugLink of [undefined, true]) {
    const received: StreamEvent[] = []
    await streamRun({ ...payload, debugLink }, event => received.push(event))
    assert.deepEqual(received, debugLink ? [link, confirm, failed] : [confirm, failed])
  }
})
