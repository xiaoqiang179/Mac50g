import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { applyActivityEvent, finishActivity, modelHistory } from '../src/activity.js'
import { toolDetail, toolTitle } from '../src/tool-summary.js'
import type { ActivityEntry } from '../src/types.js'
import { language } from '../src/i18n.js'

beforeEach(() => { language.value = 'zh-Hans' })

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

test('数值卡区分目标、实际按键、原字段核对和输入后的新选中项', () => {
  const entries: ActivityEntry[] = []
  const call = { id: 'n', name: 'enter_number', args: { value: '-0.50', target: 'field' } }
  applyActivityEvent(entries, { type: 'tool_start', ...call })
  applyActivityEvent(entries, { type: 'tool_result', ...call, result: {
    keys: ['zero', 'decimal', 'five', 'zero', 'negate', 'enter'],
    matched: true,
    display: {
      text: 'X: -0.50\nY: 3',
      elements: [
        { text: '3', x: 20, y: 21, selected: true },
        { text: 'OK', inverted: true, selected: false },
      ],
    },
  } })
  const [entry] = entries
  assert.ok(entry.type === 'tool')
  assert.equal(entry.tool.title, '录入数值')
  assert.equal(entry.tool.detail, [
    '表单 · -0.50', 'zero decimal five zero negate enter', '数值已核对',
    '当前选中 · 3 (20, 21)', 'X: -0.50', 'Y: 3',
  ].join('\n'))
  const mismatch = toolDetail('enter_number', { target: 'stack', value: '-5' }, {
    keys: ['five', 'negate', 'enter'], matched: false, observed: '5', stack: { text: '5' },
  })
  assert.match(mismatch, /入栈 · -5\nfive negate enter\n数值不符 · 读到 5\n栈顶 · 5/)
  assert.match(toolDetail('enter_number', { value: '0' }, { matched: null }), /未能核对数值/)
})

test('按键卡展示自动读屏和实际接受的按键，兼容旧记录和读回异常', () => {
  assert.equal(toolDetail('hold_key', { key: 'leftShift', down: false }, { display: { text: 'X: 1' } }),
    '释放 leftShift\nX: 1')
  const args = { keys: ['down', 'bad'] }
  assert.equal(toolDetail('press_keys', args, { rejected: ['bad'] }), 'down bad\n拒绝：bad')
  assert.equal(toolDetail('press_keys', args, {
    accepted: ['down'], rejected: ['bad'], display: { text: 'Y: 2' },
  }), 'down\n拒绝：bad\nY: 2')
  assert.equal(toolDetail('press_keys', args, { accepted: [], cancelled: true }), '按键已取消')
  assert.equal(toolDetail('press_keys', args, { accepted: ['down'], readbackError: '超时' }),
    'down\n读回失败 · 超时')
  assert.equal(toolDetail('enter_rpn', { value: 'RANK' }, { pending: true, stack: { text: '旧值' } }),
    'RANK\n计算器正在执行')
  assert.equal(toolDetail('enter_rpn', { value: 'RANK' }, { stack: { text: '10' }, display: { text: '1: 10' } }),
    'RANK\n栈顶 · 10\n1: 10')
})

test('撤回应答时不保留错误步骤，也不删除实际工具记录', () => {
  const entries: ActivityEntry[] = []
  applyActivityEvent(entries, { type: 'answer_delta', text: '按了 quote' })
  applyActivityEvent(entries, { type: 'tool_start', id: 'a', name: 'read_stack', args: { level: 1 } })
  applyActivityEvent(entries, { type: 'answer_reset' })
  applyActivityEvent(entries, { type: 'answer_delta', text: 'variable sine' })
  assert.deepEqual(entries.map(e => e.type), ['tool', 'answer'])
  assert.doesNotMatch(JSON.stringify(entries), /quote/)
})

test('仅相同思考来源可以回放推理，截断和取消的答复不写入历史', () => {
  const answer = {
    id: 'test', role: 'assistant' as const, text: '42', reasoningSource: 'source-a',
    activity: [{ id: '1', type: 'reasoning' as const, text: '上一轮', streaming: false }],
  }
  const visible = { role: 'assistant', content: '42' }
  assert.deepEqual(modelHistory([answer], 'source-a'), [{ ...visible, reasoningContent: '上一轮' }])
  assert.deepEqual(modelHistory([answer], 'source-b'), [visible])
  assert.deepEqual(modelHistory([answer]), [visible])
  assert.deepEqual(modelHistory([
    { ...answer, error: { code: 'model_truncated', message: '' } },
    { ...answer, stopped: { code: 'cancelled', message: '' } },
  ], 'source-a'), [])
})
