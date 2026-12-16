import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyActivityEvent, finishActivity } from '../src/activity.js'
import { toolDetail, toolTitle } from '../src/tool-summary.js'
import type { ActivityEntry } from '../src/types.js'

test('思考、工具、正文按到达顺序保留，迟到结果只更新原工具', () => {
  const entries: ActivityEntry[] = []
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '第一' })
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '轮' })
  applyActivityEvent(entries, { type: 'tool_start', id: 'a', name: 'read_stack', args: {} })
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '第二轮' })
  applyActivityEvent(entries, { type: 'answer_delta', text: '结果' })
  applyActivityEvent(entries, { type: 'tool_start', id: 'b', name: 'read_display_text', args: {} })
  const ids = entries.map(e => e.id)
  applyActivityEvent(entries, { type: 'tool_result', id: 'a', name: 'read_stack', args: {}, error: '失败' })
  assert.deepEqual(entries.map(e => e.type), ['reasoning', 'tool', 'reasoning', 'answer', 'tool'])
  assert.deepEqual(entries.map(e => e.id), ids)
  assert.equal(entries[0]?.type === 'reasoning' && entries[0].text, '第一轮')
  assert.equal(entries[0]?.type === 'reasoning' && entries[0].streaming, false)
  assert.equal(entries[1]?.type === 'tool' && entries[1].tool.status, 'error')
})

test('模型轮次与结束封存思考，空增量不生成条目', () => {
  const entries: ActivityEntry[] = []
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '' })
  assert.equal(entries.length, 0)
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '旧轮次' })
  finishActivity(entries)
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '新轮次' })
  finishActivity(entries)
  assert.equal(entries.length, 2)
  assert.ok(entries.every(e => e.type === 'reasoning' && !e.streaming))
})

test('read_printer 工具摘要显示纸带字节与文本', () => {
  assert.equal(toolTitle('read_printer'), '读取打印机纸带')
  const detail = toolDetail('read_printer', {}, {
    available: true, bytes: 3, lineCount: 2, graphicsLineCount: 0, text: 'A\nB',
  })
  assert.match(detail, /字节 3 · 2 行 · 图形 0 行/)
  assert.match(detail, /A\nB/)
  assert.equal(toolDetail('read_printer', {}, { available: false }), '(打印机不可用)')
})
