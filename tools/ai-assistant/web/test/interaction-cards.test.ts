import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { applyActivityEvent, evidenceLabel } from '../src/activity.js'
import { language } from '../src/i18n.js'
import { streamRun, validConfirmation } from '../src/stream.js'
import { toolDetail, toolStatusLabel, validReadback } from '../src/tool-summary.js'
import type { ActivityEntry } from '../src/types.js'
import { chatPage } from './chat-page.js'

const reading = {
  role: 'foreground', inputRevision: 2, stack: { depth: 1, levels: [{ level: 1, type: 'real', value: '7.25' }] },
  display: { text: 'RAD\n7.25', softkeys: ['', 'A', '', 'B', 'C', ''] },
}
const receipts = [{ ...reading, step: 1 }]

function card(name: string, result: unknown) {
  const entries: ActivityEntry[] = []
  const call = { name, id: 'call', args: { private: 'untrusted-input' } }
  applyActivityEvent(entries, { ...call, type: 'tool_start' })
  applyActivityEvent(entries, { ...call, type: 'tool_result', result })
  const entry = entries[0]
  assert.ok(entry.type === 'tool')
  return entry.tool
}

test('separate a foreground readback from an unfinished batch, no input and an unknown effect', () => {
  language.value = 'zh-Hans'
  const operation = { ...reading, inputSent: true, receipts, keyboard: ['private-map'], remaining: 0 }
  const complete = card('operate_calculator', operation)
  assert.equal(complete.status, 'readback')
  assert.match(complete.detail, /前台已读回.*本批已读回 1 步.*7.25.*F1 · —.*F2 · A.*F6 · —/s)
  assert.doesNotMatch(JSON.stringify(complete), /private-map|untrusted-input|任务完成/)
  const partial = card('operate_calculator', { ...operation, remaining: 2 })
  assert.equal(partial.status, 'unfinished')
  assert.match(partial.detail, /还有 2 步未执行/)
  const rejected = card('operate_calculator', { error: 'invalid_input', inputSent: false, hint: 'private-hint' })
  assert.equal(rejected.status, 'notSent')
  assert.doesNotMatch(rejected.detail, /private-hint|已读回/)
  const uncertain = card('operate_calculator', { ...operation, inputSent: null, step: 2, error: 'unconfirmed_effect' })
  assert.equal(uncertain.status, 'unknown')
  assert.match(uncertain.detail, /结果未知，请勿重复执行.*停止在第 2 步/s)
  assert.equal(card('operate_calculator', { ...operation, receipts: [{}] }).status, 'unknown')
  assert.equal(card('operate_calculator', { ...operation, role: 'sandbox' }).status, 'unknown')
  assert.equal(card('operate_calculator', { ...operation, display: null }).status, 'unknown')
  assert.equal(card('operate_calculator', { ...operation, step: 2, error: 'no_input' }).status, 'unfinished')
  assert.equal(card('read_calculator', { ...reading, stack: null, main: false }).status, 'readback')
  language.value = 'en'
  assert.equal(toolStatusLabel(complete.status), 'Foreground readback')
  assert.match(partial.detail, /Batch incomplete.*Steps still to run · 2/s)
})

test('a confirmed wake shows precisely the task steps still awaiting input, in both languages', () => {
  language.value = 'zh-Hans'
  const wake = { ...reading, wake: 'confirmed', inputSent: true, taskInputSent: false,
    remaining: 3, changed: false, foregroundReadRequired: false }
  const fresh = card('operate_calculator', wake)
  assert.equal(fresh.status, 'unfinished')
  assert.equal(fresh.title, '计算器已唤醒')
  assert.match(fresh.detail, /已唤醒.*任务按键尚未发送.*还有 3 步未执行.*7.25/s)
  assert.doesNotMatch(fresh.detail, /未知|本批已读回|重新读取/)
  const changed = card('operate_calculator', { ...wake, changed: true, foregroundReadRequired: true })
  assert.match(changed.detail, /继续前需重新读取前台状态/)
  language.value = 'en'
  assert.match(fresh.title, /Calculator awake/)
  assert.match(fresh.detail, /No keys for the requested steps have been sent.*Steps still to run · 3/s)
  assert.match(changed.detail, /Read the foreground again/)
  for (const malformed of [{ remaining: 0 }, { remaining: 1.25 }, { taskInputSent: true },
    { inputSent: null }, { role: 'sandbox' }, { receipts }]) {
    const invalid = card('operate_calculator', { ...wake, ...malformed })
    assert.equal(invalid.status, 'unknown')
    assert.doesNotMatch(invalid.detail, /is awake|Steps with readback/)
  }
})

test('distinguish a skipped wake from a missing wake receipt without inventing a task result', () => {
  language.value = 'zh-Hans'
  const skipped = card('operate_calculator', {
    error: 'device_changed', wake: 'not_sent', inputSent: false, remaining: 2,
  })
  assert.equal(skipped.status, 'notSent')
  assert.match(skipped.detail, /未发送唤醒按键.*重新读取前台状态/s)
  const uncertain = card('operate_calculator', {
    ...reading, error: 'unconfirmed_wake', wake: 'unknown', inputSent: null, remaining: 2,
  })
  assert.equal(uncertain.status, 'unknown')
  assert.match(uncertain.detail, /唤醒结果未知.*勿重复按 ON/)
  language.value = 'en'
  assert.match(skipped.detail, /wake key was not sent/)
  assert.match(uncertain.detail, /Wake outcome unknown/)
})

test('an unconfirmed display never exposes provisional RAM or changes the confirmed power receipt', () => {
  language.value = 'zh-Hans'
  const hidden = { visibility: 'unconfirmed', depth: 1, levels: [{ level: 1, type: 'integer', value: '418921' }] }
  const uncertain = { ...reading, kind: 'unknown', stack: null, main: false, deviceStack: hidden }
  const wake = card('operate_calculator', { ...uncertain, wake: 'confirmed', inputSent: true, taskInputSent: false,
    remaining: 1, changed: false, foregroundReadRequired: true })
  assert.equal(wake.status, 'unfinished')
  assert.match(wake.detail, /已唤醒.*当前画面未确认/s)
  assert.doesNotMatch(wake.detail, /唤醒结果未知|418921/)
  for (const result of [uncertain, { ...uncertain, stack: hidden, main: true }]) {
    assert.equal(validReadback(result), false)
    assert.doesNotMatch(toolDetail('read_calculator', result), /418921/)
    const read = card('read_calculator', result)
    assert.equal(read.status, 'unknown')
    assert.match(read.title, /当前画面未确认/)
    assert.match(read.detail, /无法核实可见堆栈.*F6 · —/s)
    assert.doesNotMatch(JSON.stringify(read), /418921|前台已读回|结果未知|空堆栈/)
  }
  language.value = 'en'
  assert.match(wake.detail, /calculator is awake.*Screen unconfirmed/s)
  const panel = card('read_calculator', { ...uncertain, kind: 'form' })
  assert.equal(panel.status, 'readback')
  assert.doesNotMatch(JSON.stringify(panel), /418921|Screen unconfirmed/)
})

test('clarification, progress and both histories report their activity without replaying hidden records', () => {
  language.value = 'en'
  const prompt = card('ask_user', { status: 'waiting' })
  assert.equal(prompt.status, 'waiting')
  assert.equal(prompt.title, 'Ask for clarification')
  assert.equal(evidenceLabel({ status: 'pending', answerDelivered: true, verified: false }), 'awaitingUser')
  assert.equal(evidenceLabel({ status: 'partial', answerDelivered: false, verified: false }), 'taskIncomplete')
  assert.equal(card('update_progress', { error: 'invalid_arguments' }).status, 'error')
  assert.equal(card('update_progress', { status: 'shown' }).status, 'done')
  const rows = { entries: ['sensitive'], total: 78, answer: 'sensitive' }
  for (const history of [
    card('read_task_history', { ...rows, historical: true }),
    card('read_history', { ...rows, role: 'sandbox', status: 'ok' }),
  ]) {
    assert.equal(history.status, 'done')
    assert.match(history.detail, /1 of 78 historical records/)
    assert.doesNotMatch(JSON.stringify(history), /sensitive/)
  }
  language.value = 'zh-Hans'
  assert.equal(prompt.detail, '等待你补充信息')
})

test('distinguish sandbox observation and return from a real foreground read', () => {
  language.value = 'zh-Hans'
  const returned = card('return_to_foreground', { role: 'sandbox', status: 'returned', foregroundReadRequired: true })
  assert.equal(returned.status, 'returned')
  assert.match(returned.detail, /重新读取前台/)
  const observation = card('read_sandbox', { role: 'sandbox', attempt: 1, status: 'ok' })
  assert.match(observation.detail, /仅在沙箱内探索/)
  assert.equal(card('sandbox_keys', { role: 'sandbox', status: 'romError', attempt: 1 }).status, 'error')
  assert.equal(card('sandbox_keys', { role: 'sandbox', status: 'prompt', attempt: 1 }).status, 'waiting')
  language.value = 'en'
  assert.match(returned.title, /Return to the foreground/)
  assert.doesNotMatch(returned.detail, /Foreground readback/)
})

test('render task scope and actual gesture order with holds, chords and safely escaped original text', async context => {
  const { App, language } = await chatPage(context)
  context.mock.method(globalThis, 'fetch', async () => Response.json({ models: ['test'] }))
  language.value = 'zh-Hans'
  const scope = 'May change settings.\nReview <button>Run</button>\nRAD\n7.25'
  const actions = [
    { proposal: { cmd: 'CMD' }, gestures: [{ key: 'alpha' }, { key: 'c', ms: 500 }] },
    { proposal: { push: '12' }, gestures: [{ key: 'one' }, { key: 'two' }] },
    { proposal: { keys: [{ chord: ['leftShift', 'soft1'], ms: 400 }], expecting: { label: 'EDIT' } },
      gestures: [{ chord: ['leftShift', 'soft1'], ms: 400 }] },
  ]
  const approval = { type: 'confirmation', kind: 'task', id: 'review', intent: 'Request', highImpact: true, scope, actions }
  assert.equal(validConfirmation(approval), true)
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      state.confirmation.value = approval
      return state
    },
  }))
  assert.match(html, /May change settings.*&lt;button&gt;Run.*拟执行的操作和按键顺序（3 步）/s)
  assert.match(html, /命令 · CMD.*alpha → c（按住 500 毫秒）.*one → two.*EDIT.*leftShift \+ soft1（按住 400 毫秒）/s)
  assert.match(html, /查看操作原文.*proposal.*gestures.*仅允许此次操作/s)
  assert.doesNotMatch(html, /<button>Run/)
})

test('reject empty, malformed and ordinary action cards before manual or automatic approval', async context => {
  const task = { type: 'confirmation', kind: 'task', id: 'approval', intent: 'Request', scope: 'Scope', highImpact: true }
  const action = { proposal: { cmd: 'CMD' }, gestures: [{ key: 'a' }] }
  assert.equal(validConfirmation(task), true)
  assert.equal(validConfirmation({ ...task, highImpact: false, actions: [action] }), false)
  for (const actions of [
    null, 'text', [], [null], [{}], [{ ...action, token: 'private' }], [action, { ...action, proposal: {} }],
    [{ ...action, proposal: { cmd: 'CMD', push: '7' } }], [{ ...action, proposal: { keys: [] } }],
    [{ ...action, proposal: { keys: ['a'], expecting: { label: null } } }],
    ...[[], [1], ['a'], [{ key: '' }], [{ key: 'a', chord: ['b', 'c'] }], [{ key: 'a', ms: -5 }],
      [{ chord: ['a', 1] }], [{ chord: [] }], [{ chord: ['a'] }]].map(gestures => [{ ...action, gestures }]),
  ]) assert.equal(validConfirmation({ ...task, actions }), false)
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/run')
    return new Response('data: ' + JSON.stringify({ ...task, highImpact: false, actions: [action] }) + '\n\n')
  })
  for (const mode of ['automatic', 'manual'] as const) {
    await assert.rejects(streamRun({ language: 'en', apiKey: 'test', provider: 'openai', intent: 'Request' },
      () => assert.fail('No confirmation card should appear'), undefined, { mode, signal: new AbortController().signal }),
    { code: 'invalidConfirmation' })
  }
})

test('never read proposed actions out of scope or display text', async context => {
  const { App } = await chatPage(context)
  context.mock.method(globalThis, 'fetch', async () => Response.json({ models: ['test'] }))
  const scope = 'Review this screen.\n[{"cmd":"ABC"}]\n[[{"key":"alpha"}]]'
  const html = await renderToString(h({
    ...App,
    async setup(props: unknown, ctx: unknown) {
      const state = App.setup(props, ctx)
      state.confirmation.value = { kind: 'task', id: 'scope', intent: 'Request', highImpact: true, scope }
      return state
    },
  }))
  assert.match(html, /Review this screen.*ABC.*alpha/s)
  assert.doesNotMatch(html, /Proposed actions and key order|Command · ABC|View original action data/)
})
