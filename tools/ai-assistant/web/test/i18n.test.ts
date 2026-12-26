import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computed, reactive } from 'vue'
import { applyActivityEvent } from '../src/activity.js'
import { calculationSuggestions, feedbackText, installLanguage, language, requestFailure, resolveLanguage, t, translations } from '../src/i18n.js'
import { fetchModels, streamRun } from '../src/stream.js'
import { toolTitle } from '../src/tool-summary.js'
import type { ActivityEntry, StreamEvent } from '../src/types.js'

test('prefer the host language, follow browser preferences in standalone mode and fall back to English', () => {
  assert.equal(resolveLanguage('en', ['zh-CN']), 'en')
  assert.equal(resolveLanguage('zh-Hans', ['en']), 'zh-Hans')
  assert.equal(resolveLanguage(undefined, ['fr', 'zh-SG', 'en']), 'zh-Hans')
  assert.equal(resolveLanguage(undefined, ['zh-Hant', 'en-GB', 'zh-CN']), 'en')
  assert.equal(resolveLanguage(undefined, ['invalid_tag', 'zh-Hans-CN']), 'zh-Hans')
  assert.equal(resolveLanguage(undefined, ['de']), 'en')
})

test('provide both languages with matching numbered placeholders and preserve inserted text', () => {
  const chinese = translations['zh-Hans']
  assert.deepEqual(Object.keys(chinese).sort(), Object.keys(translations.en).sort())
  for (const [key, en] of Object.entries(translations.en)) {
    const zh = chinese[key as keyof typeof chinese]
    assert.doesNotMatch(en, /\p{Script=Han}/u, key)
    assert.ok(en.trim() && zh.trim(), key)
    assert.deepEqual(en.match(/\{\d+\}/g)?.sort(), zh.match(/\{\d+\}/g)?.sort(), key)
  }
  language.value = 'en'
  assert.equal(t('display', 'X: {1} $&'), 'Display: X: {1} $&')
})

test('explain conversation-scoped automatic execution and clear-stack confirmation in both languages', () => {
  const modes = computed(() => [t('approvalManual'), t('approvalAutomatic')])
  language.value = 'zh-Hans'
  assert.deepEqual(modes.value, ['逐次确认', '自动执行'])
  assert.match(t('automaticScope'), /仅限本对话.*开机.*打印.*清栈仍需单独确认/)
  language.value = 'en'
  assert.deepEqual(modes.value, ['Ask each time', 'Auto-run'])
  assert.match(t('automaticScope'), /only to this chat.*turning on the calculator.*printing.*Clearing the stack still requires confirmation/)
})

test('expand reasoning and update model admission and truncation errors on a language change', () => {
  assert.equal('toggleReasoning' in translations.en, false)
  const failures = ['unsupported_reasoning_model', 'unsupported_vision_model', 'model_truncated', 'model_request_failed']
    .map(code => requestFailure(Object.assign(new Error('provider detail'), { code }), 'runFailed'))
  language.value = 'zh-Hans'
  assert.equal(t('showReasoning'), '展开或收起思考过程')
  assert.deepEqual(failures.map(feedbackText), [
    '无法确认所选模型支持思考，请改选支持思考的模型。',
    '所选模型无法接收图片，请改选支持图像输入的模型。',
    '模型已达到输出上限，未执行不完整的步骤。',
    '模型请求失败，请检查所选模型和连接设置。',
  ])
  language.value = 'en'
  assert.equal(t('showReasoning'), 'Show or hide reasoning')
  assert.deepEqual(failures.map(feedbackText), [
    'Couldn’t confirm reasoning support. Select a model that supports reasoning.',
    'The selected model can’t accept images. Select a model that supports image input.',
    'The model reached its output limit. Incomplete steps were not executed.',
    'The model request failed. Check the model and connection settings.',
  ])
})

test('suggest calculations in both languages and keep manual searches visible during execution', () => {
  const suggestions = computed(calculationSuggestions)
  language.value = 'zh-Hans'
  assert.equal(t('prompt'), '输入计算任务，例如 12 × 34')
  assert.deepEqual(suggestions.value, ['计算 12 × 34', '计算 sin(π/2)', '计算 √169', '计算 2 的 10 次方'])
  assert.equal(toolTitle('search_hp50g_manual'), '查询 HP 50g 手册')
  language.value = 'en'
  assert.equal(t('prompt'), 'Enter a calculation, e.g. 12 × 34')
  assert.deepEqual(suggestions.value, ['Calculate 12 × 34', 'Calculate sin(π/2)', 'Calculate √169', 'Calculate 2 to the 10th power'])
  assert.equal(toolTitle('search_hp50g_manual'), 'Search the HP 50g manual')
})

test('update the open page title, status and tool cards without interrupting the current activity stream', () => {
  const host = Object.assign(new EventTarget(), {
    document: { title: '', documentElement: { lang: '' } },
    mac50gLanguage: 'zh-Hans',
    navigator: { languages: ['en'] },
  })
  installLanguage(host as unknown as Window)
  const history = reactive<ActivityEntry[]>([])
  const call = { id: 'step-1', name: 'read_calculator', args: {} }
  applyActivityEvent(history, { type: 'answer_delta', text: '原有回答' })
  applyActivityEvent(history, { type: 'tool_start', ...call })
  const entry = history[1]
  assert.ok(entry.type === 'tool')
  const title = computed(() => entry.tool.title)
  const detail = computed(() => entry.tool.detail)
  const status = computed(() => feedbackText({ code: 'thinking', message: 'old' }))
  assert.equal(host.document.title, 'Mac50g AI 助手')
  assert.equal(host.document.documentElement.lang, 'zh-Hans')
  assert.equal(title.value, '读取栈和屏幕')
  assert.equal(status.value, '正在思考…')
  assert.equal(detail.value, '')
  host.mac50gLanguage = 'en'
  host.dispatchEvent(new Event('mac50g-language'))
  assert.equal(host.document.title, 'Mac50g AI Assistant')
  assert.equal(host.document.documentElement.lang, 'en')
  assert.equal(title.value, 'Read stack and display')
  assert.equal(status.value, 'Thinking…')
  assert.equal(entry.tool.status, 'running')
  applyActivityEvent(history, { type: 'tool_result', ...call, result: {
    stack: { depth: 1, levels: [{ level: 1, type: 'integer', value: '1' }] },
    display: { text: 'LCD 1', softkeys: ['EDIT', '', '', '', '', 'CLEAR'] },
  } })
  const keys = 'F1 · EDIT  F2 · —  F3 · —  F4 · —  F5 · —  F6 · CLEAR'
  assert.equal(detail.value, '  1 · 1\n\nDisplay: LCD 1\n' + keys)
  host.mac50gLanguage = 'zh-Hans'
  host.dispatchEvent(new Event('mac50g-language'))
  assert.equal(detail.value, '  1 · 1\n\n屏幕：LCD 1\n' + keys)
  assert.equal(history.length, 2)
  assert.equal(history[0].type === 'answer' && history[0].text, '原有回答')
})

test('include the language in model and run requests and relocalize timeouts, cancellations and errors', async (context) => {
  const seen: unknown[] = []
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    seen.push([url, body.language])
    if (url === '/api/models')
      return Response.json({ code: 'modelsFailed', error: 'provider detail' }, { status: 500 })
    return new Response('data: {"type":"cancelled","code":"timeout","message":"old","keys":["one","enter"]}\n\n')
  })
  language.value = 'en'
  const request = { provider: 'openai' as const, apiKey: 'test' }
  const error = await fetchModels({ ...request, language: language.value })
    .then(() => assert.fail(), err => requestFailure(err, 'runFailed'))
  assert.equal(feedbackText(error), 'Couldn’t load models.')
  assert.equal(error.message, 'provider detail')
  language.value = 'zh-Hans'
  assert.equal(feedbackText(error), '模型加载失败。')
  const events: StreamEvent[] = []
  await streamRun({ ...request, language: language.value, intent: '1' }, event => events.push(event))
  assert.deepEqual(seen, [['/api/models', 'en'], ['/api/run', 'zh-Hans']])
  const [stop] = events
  assert.ok(stop.type === 'cancelled')
  assert.equal(feedbackText(stop), '任务超时\n已执行按键：one enter')
  language.value = 'en'
  assert.equal(feedbackText(stop), 'Task timed out\nKeys pressed: one enter')
  assert.equal(feedbackText({ code: 'cancelled', message: '', keys: [] }), 'Cancelled\nKeys pressed: None')
  assert.equal(feedbackText({ message: 'old server message' }), 'old server message')
})
