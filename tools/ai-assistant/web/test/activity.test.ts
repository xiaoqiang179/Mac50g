import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { applyActivityEvent, finishActivity, modelHistory } from '../src/activity.js'
import { toolDetail, toolTitle } from '../src/tool-summary.js'
import type { ActivityEntry } from '../src/types.js'
import { language } from '../src/i18n.js'

beforeEach(() => { language.value = 'zh-Hans' })

test('keep reasoning, tools and answers in arrival order and attach late results to the original tool', () => {
  const entries: ActivityEntry[] = []
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '第一' })
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '轮' })
  applyActivityEvent(entries, { type: 'tool_start', id: 'a', name: 'read_calculator', args: {} })
  applyActivityEvent(entries, { type: 'reasoning_delta', text: '第二轮' })
  applyActivityEvent(entries, { type: 'answer_delta', text: '结果' })
  applyActivityEvent(entries, { type: 'tool_start', id: 'b', name: 'search_hp50g_manual', args: {} })
  const ids = entries.map(e => e.id)
  applyActivityEvent(entries, { type: 'tool_result', id: 'a', name: 'read_calculator', args: {}, error: '失败' })
  assert.deepEqual(entries.map(e => e.type), ['reasoning', 'tool', 'reasoning', 'answer', 'tool'])
  assert.deepEqual(entries.map(e => e.id), ids)
  assert.equal(entries[0]?.type === 'reasoning' && entries[0].text, '第一轮')
  assert.equal(entries[0]?.type === 'reasoning' && entries[0].streaming, false)
  assert.equal(entries[1]?.type === 'tool' && entries[1].tool.status, 'error')
})

test('close reasoning on a new model turn or at stream end and ignore empty deltas', () => {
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

test('show only the name of an unknown tool and hide its raw result', () => {
  assert.equal(toolTitle('future_tool'), 'future_tool')
  assert.equal(toolDetail('future_tool', { private: 'private-value' }), '')
  assert.equal(toolDetail('future_tool', 'private-value'), '')
})

test('carry visible answers into history without reasoning, truncated replies or cancelled replies', () => {
  const answer = {
    id: 'test', role: 'assistant' as const, text: '42',
    activity: [{ id: '1', type: 'reasoning' as const, text: '上一轮', streaming: false }],
  }
  const visible = { role: 'assistant', content: '42' }
  assert.deepEqual(modelHistory([answer]), [visible])
  assert.deepEqual(modelHistory([
    { ...answer, error: { code: 'model_truncated', message: '' } },
    { ...answer, stopped: { code: 'cancelled', message: '' } },
  ]), [])
})
