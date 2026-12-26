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

test('show steps separately from stack levels, six soft keys and paper without equating tool completion with task verification', () => {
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

test('list read-only levels and all six slots without exposing raw data or claiming execution after a language change', () => {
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

test('keep power-off distinct from an empty stack or a read-only tool failure', () => {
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

test('distinguish the ON receipt from task keys when stopped after wake', () => {
  for (const wake of ['sent', 'unknown']) {
    const card = record({ status: 'rejected', executed: 0, total: 3, steps: [], error: { wake, inputSent: false, step: null } })
    assert.equal(card.status, wake === 'sent' ? 'interrupted' : 'unknown')
    assert.match(card.detail, wake === 'sent' ? /ON · 已发键/ : /ON · 是否发键未知/)
    assert.doesNotMatch(card.detail, /发键前已拒绝|未发键/)
  }
})

test('flag incomplete levels or soft keys and fail a read-only call that ends without a receipt', () => {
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

test('show only attempted steps after interruption and retain key state and stack evidence alongside errors', () => {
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

test('leave uncertain prints unresolved despite paper and readback and hide proposed input after preflight rejection', () => {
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

test('display public fields only and distinguish zero depth, unknown levels and unread levels', () => {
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

test('preserve reused call IDs across turns, ignore mismatched or replayed results and close interrupted calls', () => {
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

test('separate task verification from sequence status and preserve partial, rejected or pending states despite legacy flags', () => {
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

test('keep pending approval visible after an SSE execution result and avoid reporting success on a user reply alone', async context => {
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

test('show recap availability only, keep the final answer and avoid a false readback error', () => {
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

test('hide raw recap errors while preserving other device calls and failures', () => {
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

test('retain the original request and clarification after a manual search without inventing a failed readback', async context => {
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

test('preserve explicit states and evidence with no key presses and report absent device readback', () => {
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

test('switch local failure explanations live without changing receipts or exposing other locales', () => {
  const entries = reactive<ActivityEntry[]>([])
  const errorText = { en: 'The operation was not approved. No keys were sent.', 'zh-Hans': '本次操作未获确认，未发送按键。' }
  const result = { status: 'rejected', total: 3, executed: 0, steps: [],
    error: { code: 'review_declined', step: null, inputSent: false, message: 'Recorded text' } }
  applyActivityEvent(entries, { ...call, type: 'tool_start' })
  applyActivityEvent(entries, { ...call, type: 'tool_result', result, errorText, error: result.error.message })
  const entry = entries[0]
  assert.ok(entry.type === 'tool')
  const detail = computed(() => entry.tool.detail)
  assert.ok(detail.value.includes(errorText['zh-Hans']))
  language.value = 'en'
  assert.ok(detail.value.includes(errorText.en))
  assert.doesNotMatch(detail.value, /Recorded text|\p{Script=Han}/u)
  assert.equal(entry.tool.status, 'rejected')
  assert.equal(entry.tool.error, 'Recorded text')
  assert.deepEqual(entry.tool.result, result)
  language.value = 'zh-Hans'
  assert.ok(detail.value.includes(errorText['zh-Hans']))
  assert.equal(toolDetail(name, result, undefined, { en: '', 'zh-Hans': '  ' }).split('\n').at(-1), 'Recorded text')
})

test('preserve the LCD body, original menu labels, and each of the six soft-key slots across languages', () => {
  const slots = ['EDIT', '[空]', '[未识别]', '', '[空]X', 'CLEAR']
  const result = { ...completed, display: { text: '1: [未识别] [空]', softkeys: [...slots] } }
  for (const tool of ['read_calculator', 'execute_sequence']) {
    language.value = 'en'
    const en = toolDetail(tool, result)
    assert.ok(en.includes(result.display.text))
    assert.ok(en.includes('F1 · EDIT  F2 · —  F3 · [unrecognized]  F4 · —  F5 · [空]X  F6 · CLEAR'))
    language.value = 'zh-Hans'
    assert.ok(toolDetail(tool, result).includes('F3 · [未识别]'))
    assert.deepEqual(result.display.softkeys, slots)
  }
})
