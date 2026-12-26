import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { applyActivityEvent } from '../src/activity.js'
import { language } from '../src/i18n.js'
import { buildToolRecord, toolDetail } from '../src/tool-summary.js'
import type { ActivityEntry } from '../src/types.js'

const name = 'search_hp50g_manual'
const event = { name, id: 'original-handbook', args: { query: 'RANM' } }
const format = 'original-v1'
beforeEach(() => { language.value = 'zh-Hans' })

test('count only included excerpts and images and refresh the summary after a language change', () => {
  const entries: ActivityEntry[] = []
  applyActivityEvent(entries, { type: 'tool_start', ...event })
  const [entry] = entries
  assert.ok(entry.type === 'tool')
  assert.equal(entry.tool.title, '查询 HP 50g 手册')
  applyActivityEvent(entries, { type: 'tool_result', ...event, result: {
    format, mode: 'vector', issues: ['image_missing', 'text_budget'], hits: ['G277', 'C491', 'A041'],
    blocks: [
      { id: 'G277', startPage: 312, endPage: 312, pdf: '/tmp/local.pdf', original: 'private' },
      { id: 'C491', startPage: 51, endPage: 52 },
    ],
    figures: [
      { imageId: 'hidden', blocks: ['G277', 'C491'], data: 'sensitive' },
      { imageId: 'missing', blocks: ['C491'], issue: 'image_missing' },
    ],
  } })
  assert.equal(entry.tool.title, '手册原文 · 向量检索')
  assert.equal(entry.tool.detail, [
    '原文 2 块 · 插图 1 张', 'G277 · PDF 第 312 页', 'C491 · PDF 第 51–52 页',
    '已跳过缺失的插图。', '部分内容超出文字限额，已跳过。',
  ].join('\n'))
  language.value = 'en'
  assert.equal(entry.tool.title, 'Manual · Vector search')
  assert.match(entry.tool.detail, /Excerpts 2 · Figures 1\nG277 · PDF page 312\nC491 · PDF pages 51–52/)
  assert.doesNotMatch(entry.tool.detail, /private|hidden|sensitive|local\.pdf|A041/)
})

test('distinguish keyword fallback, budgets and omission reasons and hide local paths in unknown errors', () => {
  const card = buildToolRecord(event.id, name, 'done', {
    format, mode: 'text', issues: ['vector_unavailable', 'image_budget', 'image_invalid', 'no_hits', '/tmp/source'],
  })
  assert.equal(card.title, '手册原文 · 关键词检索')
  assert.match(card.detail, /已改用关键词/)
  assert.match(card.detail, /图片限额/)
  assert.match(card.detail, /校验失败/)
  assert.match(card.detail, /未找到匹配的原文/)
  assert.doesNotMatch(card.detail, /tmp/)
  card.result = { format, mode: 'none', issues: ['db_missing'] }
  assert.equal(card.title, '手册原文 · 未取用')
  assert.match(card.detail, /未找到本机手册原文库/)
  language.value = 'en'
  assert.match(card.detail, /No local copy/)
  card.error = '/private/tmp/diagnostic'
  card.result = { format, mode: 'none', issues: ['cancelled'] }
  assert.match(card.detail, /Manual search cancelled/)
  assert.doesNotMatch(card.detail, /diagnostic/)
})

test('preserve citation and content formatting for legacy manual results', () => {
  const results = [{ source: 'User Guide', page: 3, text: 'Key reference' }]
  assert.equal(toolDetail(name, { mode: 'keyword', results }), 'User Guide PDF 第 3 页\nKey reference')
  assert.equal(toolDetail(name, { results: [] }), '未找到手册片段')
})
