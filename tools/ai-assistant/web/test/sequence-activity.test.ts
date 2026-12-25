import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { computed, reactive } from 'vue'
import { applyActivityEvent, evidenceLabel, finishActivity, finishRun } from '../src/activity.js'
import { language, t } from '../src/i18n.js'
import { streamRun } from '../src/stream.js'
import { sequenceStatus, toolDetail, toolStatusLabel } from '../src/tool-summary.js'
import type { ActivityEntry, StreamEvent } from '../src/types.js'

beforeEach(() => { language.value = 'zh-Hans' })

const name = 'execute_sequence'
const call = { id: 'round-1', name, args: { steps: [{ push: '17' }, { cmd: 'SQ' }, { cmd: 'PR1' }] } }
const display = { text: 'RAD\n{HOME}\n1: 289', softkeys: ['EDIT', '', 'RCL', '', '', 'CLEAR'] }
const printer = { available: true, bytes: 5, text: '289' }
const steps = call.args.steps.map((op, i) => ({
  step: i + 1, op, stack: { depth: 2, levels: [
    { level: 1, type: 'integer', value: i === 0 ? '17' : '289' },
    { level: 2, type: 'integer', value: '73' },
  ] },
}))
const completed = { status: 'completed', executed: 3, total: 3, steps, stack: steps[2].stack, display, printer }
const partial = {
  ...completed, status: 'interrupted', executed: 2, steps: steps.slice(0, 2),
  printer: { available: true, text: '', bytes: 0 },
  error: { code: 'cancelled', message: '授权失效', inputSent: false, step: 3 },
}
const unknown = { ...completed, status: 'unknown', executed: 2,
  error: { code: 'receipt_lost', message: '丢失回执', inputSent: null, step: 3 } }

function record(result: unknown, error?: string) {
  const entries: ActivityEntry[] = []
  applyActivityEvent(entries, { ...call, type: 'tool_start' })
  applyActivityEvent(entries, { ...call, type: 'tool_result', result, error })
  const [entry] = entries
  assert.ok(entry.type === 'tool')
  return entry.tool
}

test('步骤与逐层读回、六个软键和当前纸带独立展示，工具完成不能冒充任务核验', () => {
  const card = reactive(record(completed))
  const summary = computed(() => [card.title, toolStatusLabel(card.status), card.detail].join('\n'))
  assert.match(summary.value, /计算器操作序列\n序列已执行\n.*任务目标待核验/)
  assert.doesNotMatch(summary.value, /已验证/)
  assert.match(summary.value, /已确认 3\/3 步/)
  assert.match(summary.value, /第 1 步 · 入栈 · 17\n  1 · 17\n  2 · 73/)
  assert.match(summary.value, /第 2 步 · SQ\n  1 · 289\n  2 · 73/)
  assert.match(summary.value, /第 3 步 · PR1/)
  assert.match(summary.value, /F1 · EDIT  F2 · —  F3 · RCL  F4 · —  F5 · —  F6 · CLEAR/)
  assert.match(summary.value, /本次纸带新增 5 字节\n289$/)
  language.value = 'en'
  assert.match(summary.value, /Sequence executed.*\n.*needs verification/)
  assert.match(summary.value, /Step 1 · Push · 17/)
  assert.match(summary.value, /New printer output · 5 bytes\n289$/)
})

test('中断时只列实际尝试的步骤，错误文字不能遮住按键状态和栈证据', () => {
  const card = record(partial, partial.error.message)
  assert.equal(card.status, 'partial')
  assert.match(card.detail, /部分完成\n已确认 2\/3 步\n停止在第 3 步 · 未发键\n授权失效/)
  assert.match(card.detail, /第 2 步 · SQ/)
  assert.match(card.detail, /本次纸带新增 0 字节/)
  assert.doesNotMatch(card.detail, /PR1|第 3 步 · PR1|序列已执行/)
  const stopped = record({ ...partial, executed: 0, steps: [{ ...steps[0], stack: null }],
    stack: null, display: null, printer: null, error: { ...partial.error, inputSent: true, step: 1 } })
  assert.equal(stopped.status, 'interrupted')
  assert.match(stopped.detail, /已发键[\s\S]*未读到完整栈/)
  assert.doesNotMatch(stopped.detail, /空栈|289|PR1|73/)
})

test('未知打印即使有纸带与完整读回也不可标记完成，预检拒绝不显示提案输入', () => {
  const card = record(unknown, unknown.error.message)
  assert.equal(card.status, 'unknown')
  assert.match(card.detail, /结果未知，请勿重复执行。/)
  assert.match(card.detail, /是否发键未知/)
  assert.match(card.detail, /本次纸带新增 5 字节/)
  const declined = record({ status: 'rejected', total: 3, executed: 0, steps: [],
    error: { code: 'unsupported_state', step: null, inputSent: false, message: '设备未就绪' } })
  assert.equal(declined.status, 'rejected')
  assert.match(declined.detail, /发键前已拒绝\n已确认 0\/3 步\n未发键\n设备未就绪/)
  assert.doesNotMatch(declined.detail, /17|289|PR1|纸带/)
})

test('展示只取约定字段，零深、未知层、未取到层各自分开', () => {
  const detail = toolDetail(name, { token: 'secret' }, {
    ...completed, raw: 'secret', lcd: { data: 'secret' }, printer: { ...printer, rawBase64: 'secret' },
    steps: [
      { step: 1, op: { keys: ['enter'] }, stack: { depth: 1, levels: [{ type: 'unknown', level: 1, value: null }] } },
      { step: 2, op: { cmd: 'DROP' }, stack: { depth: 0, levels: [] } },
      { step: 3, op: { keys: ['one'] }, stack: null },
    ],
  })
  assert.doesNotMatch(detail, /secret|null|\[object Object\]/)
  assert.match(detail, /enter\n  1 · 未识别对象[\s\S]*DROP\n空栈[\s\S]*one\n未读到完整栈/)
  assert.match(detail, /结果未知/)
  for (const value of [undefined, '', {}, { ...completed, executed: 1 }, { ...completed, stack: null }]) {
    assert.equal(sequenceStatus(value), 'unknown')
  }
  assert.equal(sequenceStatus(completed, '无效'), 'unknown')
})

test('同编号的两轮调用分别保留，忽略重放和名称错配；流中断的工具不得永久执行中', () => {
  const entries: ActivityEntry[] = []
  const start = { type: 'tool_start' as const, ...call }
  applyActivityEvent(entries, start)
  applyActivityEvent(entries, { ...call, type: 'tool_result', result: partial })
  applyActivityEvent(entries, { ...call, type: 'tool_result', result: completed })
  applyActivityEvent(entries, start)
  applyActivityEvent(entries, { ...call, name: 'read_stack', type: 'tool_result', result: completed })
  finishActivity(entries)
  assert.deepEqual(entries.map(e => e.type === 'tool' && e.tool.status), ['partial', 'running'])
  finishRun(entries)
  assert.deepEqual(entries.map(e => e.type === 'tool' && e.tool.status), ['partial', 'unknown'])
  assert.ok(entries[1].type === 'tool' && entries[1].tool.detail.includes('请勿重复执行'))
})

test('任务核验显示状态独立于单次序列，旧版布尔值不能覆盖部分完成、拒绝或等待确认', () => {
  for (const [status, expected] of [
    ['partial', '部分完成'], ['unknown', '结果未知，请勿重复执行。'], ['awaiting_confirmation', '等待确认'],
    ['rejected', '请求被拒绝'], ['pending', '等待设备稳定'], ['failed', '执行失败或被拒绝'],
    ['readback', '结果已读回'], ['mismatch', '已读回，但与答复不一致'],
  ] as const) {
    assert.equal(t(evidenceLabel({ status, verified: true, readBack: true })), expected)
  }
  assert.equal(evidenceLabel({ verified: true }), 'verified')
  assert.equal(evidenceLabel({ status: 'verified', verified: false }), 'unavailable')
})

test('网页 SSE 收到执行结果后仍能显示任务等待确认，用户答复不把序列结果改成成功', async context => {
  const events: StreamEvent[] = [
    { ...call, type: 'tool_start' }, { ...call, type: 'tool_result', result: completed },
    { type: 'evidence', status: 'awaiting_confirmation', verified: false },
    { type: 'done', result: { status: 'awaiting_confirmation', answer: '是否继续？', keys: [], verified: false, toolCallCount: 1 } },
  ]
  const sse = events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('')
  context.mock.method(globalThis, 'fetch', async () => new Response(sse))
  const entries: ActivityEntry[] = []
  const labels: string[] = []
  await streamRun({ language: 'zh-Hans', provider: 'openai', apiKey: 'test', intent: '请求' }, event => {
    applyActivityEvent(entries, event)
    if (event.type === 'evidence') labels.push(t(evidenceLabel(event)))
    if (event.type === 'done') labels.push(t(evidenceLabel(event.result)))
  })
  finishRun(entries)
  assert.deepEqual(labels, ['等待确认', '等待确认'])
  assert.ok(entries[0].type === 'tool' && entries[0].tool.status === 'executed')
})
