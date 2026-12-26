import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { computed, reactive } from 'vue'
import { applyActivityEvent, completeMessage, evidenceLabel, finishActivity, finishRun, modelHistory } from '../src/activity.js'
import { language, t } from '../src/i18n.js'
import { streamRun } from '../src/stream.js'
import { sequenceStatus, toolDetail, toolStatusLabel } from '../src/tool-summary.js'
import type { ActivityEntry, ChatMessage, StreamEvent } from '../src/types.js'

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
  assert.match(summary.value, /计算器操作序列\n序列已执行\n.*原题完成情况见最终答复/)
  assert.doesNotMatch(summary.value, /已验证/)
  assert.match(summary.value, /已确认 3\/3 步/)
  assert.match(summary.value, /第 1 步 · 入栈 · 17\n  1 · 17\n  2 · 73/)
  assert.match(summary.value, /第 2 步 · SQ\n  1 · 289\n  2 · 73/)
  assert.match(summary.value, /第 3 步 · PR1/)
  assert.match(summary.value, /F1 · EDIT  F2 · —  F3 · RCL  F4 · —  F5 · —  F6 · CLEAR/)
  assert.match(summary.value, /本次纸带新增 5 字节\n289$/)
  language.value = 'en'
  assert.match(summary.value, /Sequence executed.*\n.*See the final answer/)
  assert.match(summary.value, /Step 1 · Push · 17/)
  assert.match(summary.value, /New printer output · 5 bytes\n289$/)
})

test('只读工具逐层列出现场和完整六槽，切换语言后仍不显示原始数据或声明执行成功', () => {
  const entries: ActivityEntry[] = []
  const read = { name: 'read_calculator', id: 'read', args: {} }
  applyActivityEvent(entries, { type: 'tool_start', ...read })
  applyActivityEvent(entries, { type: 'tool_result', ...read, result: {
    stack: completed.stack, display, raw: 'secret', lcd: { data: 'secret' }, printer,
  } })
  const [entry] = entries
  assert.ok(entry.type === 'tool')
  assert.equal(entry.tool.status, 'done')
  assert.equal(entry.tool.title, '读取栈和屏幕')
  assert.match(entry.tool.detail, /1 · 289\n  2 · 73\n\n屏幕：RAD/)
  assert.match(entry.tool.detail, /F1 · EDIT  F2 · —  F3 · RCL  F4 · —  F5 · —  F6 · CLEAR/)
  assert.doesNotMatch(entry.tool.detail, /secret|已验证|已执行|纸带/)
  language.value = 'en'
  assert.equal(entry.tool.title, 'Read stack and display')
  assert.match(entry.tool.detail, /Display: RAD/)
  assert.match(toolDetail(read.name, { display, stack: { depth: 0, levels: [] } }), /^Empty stack/)
})

test('关机的只读回执不冒充空栈，也不误报工具异常', () => {
  const entries: ActivityEntry[] = []
  const read = { name: 'read_calculator', id: 'read', args: {} }
  applyActivityEvent(entries, { type: 'tool_start', ...read })
  applyActivityEvent(entries, { type: 'tool_result', ...read, result: { shutdown: true, stack: null, display: null } })
  const [entry] = entries
  assert.ok(entry.type === 'tool')
  assert.equal(entry.tool.status, 'done')
  assert.match(entry.tool.detail, /已关机.*未发键/)
  language.value = 'en'
  assert.match(entry.tool.detail, /calculator is off/)
})

test('开机后停止要区分 ON 回执和题目按键', () => {
  for (const wake of ['sent', 'unknown']) {
    const card = record({ status: 'rejected', executed: 0, total: 3, steps: [], error: { wake, inputSent: false, step: null } })
    assert.equal(card.status, wake === 'sent' ? 'interrupted' : 'unknown')
    assert.match(card.detail, wake === 'sent' ? /ON · 已发键/ : /ON · 是否发键未知/)
    assert.doesNotMatch(card.detail, /发键前已拒绝|未发键/)
  }
})

test('缺层和缺软键不能冒充完整读回，流结束但缺回执时只读工具标为失败', () => {
  const incomplete = { stack: { depth: 1, levels: [completed.stack.levels[1]] },
    display: { ...display, softkeys: display.softkeys.slice(1) } }
  const read = { name: 'read_calculator', id: 'read', args: {} }
  const entries: ActivityEntry[] = []
  applyActivityEvent(entries, { type: 'tool_start', ...read })
  applyActivityEvent(entries, { type: 'tool_result', ...read, result: incomplete })
  applyActivityEvent(entries, { type: 'tool_start', ...read })
  finishRun(entries)
  assert.deepEqual(entries.map(e => e.type === 'tool' && e.tool.status), ['error', 'error'])
  const first = entries[0]
  assert.ok(first.type === 'tool')
  assert.equal(first.tool.detail, '未读到完整栈\n\n屏幕不可用')
  for (const result of [
    { ...completed, stack: incomplete.stack }, { ...completed, display: incomplete.display },
    { ...completed, stack: steps[0].stack },
    { ...completed, steps: [{ ...steps[0], stack: incomplete.stack }, ...steps.slice(1)] },
    { ...completed, printer: { ...printer, bytes: 0 } },
  ]) assert.equal(sequenceStatus(result), 'unknown')
})

test('中断时只列实际尝试的步骤，错误文字不能遮住按键状态和栈证据', () => {
  const card = record(partial, partial.error.message)
  assert.equal(card.status, 'partial')
  assert.match(card.detail, /仅执行了部分操作\n已确认 2\/3 步\n停止在第 3 步 · 未发键\n授权失效/)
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
  const detail = toolDetail(name, {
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
  applyActivityEvent(entries, { ...call, name: 'read_calculator', type: 'tool_result', result: completed })
  finishActivity(entries)
  assert.deepEqual(entries.map(e => e.type === 'tool' && e.tool.status), ['partial', 'running'])
  finishRun(entries)
  assert.deepEqual(entries.map(e => e.type === 'tool' && e.tool.status), ['partial', 'unknown'])
  assert.ok(entries[1].type === 'tool' && entries[1].tool.detail.includes('请勿重复执行'))
})

test('任务核验显示状态独立于单次序列，旧版布尔值不能覆盖部分完成、拒绝或等待确认', () => {
  for (const [status, expected] of [
    ['partial', '仅执行了部分操作'], ['unknown', '结果未知，请勿重复执行。'], ['awaiting_confirmation', '等待确认'],
    ['rejected', '请求被拒绝'], ['pending', '等待设备稳定'], ['failed', '执行失败或被拒绝'],
    ['readback', '结果已读回'], ['mismatch', '设备读回与声明的结果不一致'],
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

const localAnswer = { answer: '请确认打印对象和输出方式。', keys: [], verified: false, readBack: false,
  mismatch: false, toolCallCount: 0 }

const recap = { id: 'history', name: 'read_recap', args: {} }

test('复盘工具只展示是否有记录，终局保留答复且不误报设备读回失败', () => {
  for (const [available, toolCallCount] of [[true, 1], [false, 1], [true, 2]] as const) {
    language.value = 'zh-Hans'
    const msg: ChatMessage = { id: 'a', role: 'assistant', text: '', activity: [] }
    const lookup = { id: 'manual', name: 'search_hp50g_manual', args: {} }
    applyActivityEvent(msg.activity, { ...lookup, type: 'tool_start' })
    applyActivityEvent(msg.activity, { ...lookup, type: 'tool_result', result: {} })
    applyActivityEvent(msg.activity, { ...recap, type: 'tool_start' })
    applyActivityEvent(msg.activity, { ...recap, type: 'tool_result', result: { available, token: 'private' } })
    const entry = msg.activity[1]
    assert.ok(entry.type === 'tool')
    assert.equal(entry.tool.status, 'done')
    assert.equal(entry.tool.title, '读取上次操作记录')
    assert.match(entry.tool.detail, available ? /已读取.*未发键/ : /暂无操作记录.*未发键/)
    assert.doesNotMatch(JSON.stringify(entry), /private/)
    language.value = 'en'
    assert.equal(entry.tool.title, 'Read previous operations')
    assert.match(entry.tool.detail, available ? /Retrieved.*No keys/ : /No previous.*No keys/)
    const answer = available ? '上一次按键为 one。' : '没有记录。'
    completeMessage(msg, { ...localAnswer, answer, toolCallCount })
    assert.equal(msg.text, answer)
    assert.equal(msg.evidence, undefined)
  }
})

test('复盘回执异常时不显示原始错误，其他设备调用和失败状态仍保留', () => {
  const entries: ActivityEntry[] = []
  for (const result of [{ available: 'yes' }, { available: true }, undefined]) {
    applyActivityEvent(entries, { ...recap, type: 'tool_start' })
    if (result) applyActivityEvent(entries, { ...recap, type: 'tool_result', result,
      error: result.available === true ? 'private' : undefined })
  }
  finishRun(entries)
  for (const entry of entries) {
    assert.ok(entry.type === 'tool')
    assert.equal(entry.tool.status, 'error')
    assert.equal(entry.tool.detail, '未能读取上次操作记录。')
    assert.doesNotMatch(JSON.stringify(entry), /private/)
  }
  const msg: ChatMessage = { id: 'a', role: 'assistant', text: '', activity: [] }
  applyActivityEvent(msg.activity, { ...recap, type: 'tool_start' })
  applyActivityEvent(msg.activity, { ...recap, type: 'tool_result', result: { available: true } })
  completeMessage(msg, { ...localAnswer, toolCallCount: 1, status: 'failed' })
  assert.equal(msg.evidence?.status, 'failed')
  applyActivityEvent(msg.activity, { ...call, type: 'tool_start' })
  completeMessage(msg, { ...localAnswer, toolCallCount: 1 })
  assert.equal(evidenceLabel(msg.evidence!), 'unavailable')
})

test('只查手册后追问，保留原题和问句供下一轮补充，无状态答复不生成读回失败卡', async context => {
  const original = '生成一个随机 10*10矩阵并计算器行列式，然后打印出来'
  const reply = '打印原矩阵，结果到打印机'
  const lookup = { id: 'manual', name: 'search_hp50g_manual', args: { query: original } }
  const sent: string[] = []
  context.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    sent.push(String(init.body))
    const events: StreamEvent[] = [
      { ...lookup, type: 'tool_start' }, { ...lookup, type: 'tool_result', result: {} },
      { type: 'done', result: localAnswer },
    ]
    return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''))
  })
  const first: ChatMessage = { id: 'a', role: 'assistant', text: '', activity: [] }
  const payload = { conversationId: 'same', provider: 'deepseek' as const, apiKey: 'test', language: language.value }
  await streamRun({ ...payload, intent: original }, event => {
    if (event.type === 'done') completeMessage(first, event.result)
    else applyActivityEvent(first.activity, event)
  })
  assert.equal(first.evidence, undefined)
  assert.deepEqual(first.activity.map(entry => entry.type), ['tool', 'answer'])
  const history = modelHistory([{ id: 'u', role: 'user', text: original, activity: [] }, first])
  await streamRun({ ...payload, intent: reply, history }, () => {})
  assert.deepEqual(JSON.parse(sent[1]), { ...payload, intent: reply, history: [
    { role: 'user', content: original }, { role: 'assistant', content: localAnswer.answer },
  ] })
})

test('零按键时保留明确状态和既有证据，设备调用缺读回仍展示真实失败', () => {
  type Result = Extract<StreamEvent, { type: 'done' }>['result']
  const cases: [Partial<Result>, string, string][] = [
    [{ status: 'awaiting_confirmation' }, '等待确认', 'Waiting for confirmation'],
    [{ status: 'failed' }, '执行失败或被拒绝', 'Execution failed or declined'],
    [{ status: 'unknown' }, '结果未知，请勿重复执行。', 'Outcome unknown. Do not repeat the operation.'],
    [{ toolCallCount: 1 }, '未能从计算器读回', 'Couldn’t read calculator output'],
    [{ keys: ['enter'] }, '未能从计算器读回', 'Couldn’t read calculator output'],
  ]
  for (const [result, zh, en] of cases) {
    const message: ChatMessage = { id: '1', role: 'assistant', text: '', activity: [] }
    completeMessage(message, { ...localAnswer, ...result })
    assert.ok(message.evidence)
    language.value = 'zh-Hans'
    assert.equal(t(evidenceLabel(message.evidence)), zh)
    language.value = 'en'
    assert.equal(t(evidenceLabel(message.evidence)), en)
  }
  const prior = { status: 'unknown' as const, verified: false }
  const message: ChatMessage = { id: '2', role: 'assistant', text: '', activity: [], evidence: prior }
  completeMessage(message, localAnswer)
  assert.equal(message.evidence, prior)
})
