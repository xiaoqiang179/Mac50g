import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { completeMessage, evidenceLabel, modelHistory, projectEvidence } from '../src/activity.js'
import type { ChatMessage, Evidence, StreamEvent } from '../src/types.js'

const device = { status: 'verified', verified: true, readBack: true, stack: { text: '289' } } satisfies Evidence
const assessed = {
  ...device, completion: 'partial',
  checks: [
    { requirement: '计算 <button>平方</button>', status: 'met', finding: '得到 289', evidence: ['s2.1', 'f1'] },
    { requirement: '打印', status: 'missing', finding: '没有打印记录', evidence: [] },
  ],
} satisfies Evidence

test('keep the model verdict consistent from stream to result without replacing device verification or carrying checks into the next turn', () => {
  const message: ChatMessage = { id: 'm', role: 'assistant', text: '', activity: [] }
  const event: StreamEvent = { type: 'evidence', ...assessed }
  const result = { ...assessed, answer: '已计算，尚未打印。', keys: ['SQ'], toolCallCount: 1 }
  message.evidence = projectEvidence(event)
  const before = message.evidence
  completeMessage(message, result)
  assert.deepEqual(message.evidence, before)
  assert.equal(message.evidence.completion, 'partial')
  assert.deepEqual(message.evidence.checks, assessed.checks)
  assert.equal(evidenceLabel(message.evidence), 'verified')
  assert.deepEqual(modelHistory([message]), [{ role: 'assistant', content: result.answer }])
  assert.equal(evidenceLabel({ ...assessed, completion: 'complete', status: 'partial' }), 'partial')
})

test('natural text answers never become calculator observations or structured claims', () => {
  const message: ChatMessage = { id: 'm', role: 'assistant', text: '', activity: [] }
  const reply = { answerDelivered: true, status: 'answered', answer: 'I printed 42.', keys: [],
    readBack: false, verified: false, toolCallCount: 0, completion: 'complete', checks: assessed.checks } as const
  completeMessage(message, { ...reply, keys: [] })
  assert.ok(message.evidence?.answerDelivered)
  assert.equal(evidenceLabel(message.evidence), 'answerOnly')
  assert.equal(message.evidence.checks, undefined)
  assert.equal(message.evidence.completion, undefined)
  assert.deepEqual(modelHistory([message]), [{ role: 'assistant', content: reply.answer }])
  const interrupted = projectEvidence({ answerDelivered: true, status: 'unknown', verified: false })
  assert.equal(evidenceLabel(interrupted), 'sequenceUnknown')
})

test('exclude unknown verdicts, missing conclusions and private fields from the model assessment', () => {
  assert.equal(projectEvidence({ ...device, checks: assessed.checks }).checks, undefined)
  assert.equal(projectEvidence({ ...assessed, completion: 'verified' } as unknown as Evidence).completion, undefined)
  const malformed = { ...assessed, checks: [
    { ...assessed.checks[0], token: 'hidden' }, null, { ...assessed.checks[0], status: 'done' },
    { ...assessed.checks[1], evidence: [{ token: 'hidden' }] },
  ] } as unknown as Evidence
  assert.deepEqual(projectEvidence(malformed).checks, [assessed.checks[0]])
})

test('separate model and device results, escape checks in order and tolerate missing legacy fields', async () => {
  const server = await createServer({
    root: fileURLToPath(new URL('../../../', import.meta.url)), configFile: false, plugins: [vue()],
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  try {
    const { default: Panel } = await server.ssrLoadModule('/src/components/EvidencePanel.vue')
    const { language } = await server.ssrLoadModule('/src/i18n.ts')
    const render = (evidence: Evidence) => renderToString(h(Panel, { evidence }))
    language.value = 'zh-Hans'
    const html = await render(assessed)
    assert.match(html, /设备执行已核验.*栈层：289.*模型判断 · 原题部分完成.*逐项核对（2 项）/s)
    assert.match(html, /已满足 · 计算 &lt;button&gt;平方&lt;\/button&gt;.*得到 289.*证据编号 · s2.1 · f1.*未满足 · 打印.*没有打印记录/s)
    assert.doesNotMatch(html, /<button/)
    assert.equal(html.match(/<svg/g)?.length, 1)
    assert.doesNotMatch(await render(device), /模型判断|逐项核对/)
    assert.match(await render({ ...device, completion: 'complete' }), /模型判断 · 原题已完成/)
    language.value = 'en'
    assert.match(await render(assessed), /Calculator execution verified.*Model assessment · Request partially completed.*Met · .*Unmet · /s)
    const uncertain = await render({ verified: false, status: 'readback', completion: 'uncertain',
      checks: [{ ...assessed.checks[1], status: 'uncertain' }] })
    assert.match(uncertain, /Output retrieved.*Model assessment · Completion uncertain.*Uncertain · 打印/s)
    assert.doesNotMatch(uncertain, /<svg|Evidence · /)
    assert.doesNotMatch(await render(device), /Model assessment|Review by requirement/)
    const prose = await render({ status: 'answered', answerDelivered: true, verified: false })
    assert.match(prose, /No calculator readings for this reply/)
    assert.doesNotMatch(prose, /<svg|verified|Couldn’t read/)
    assert.match(await render({ ...device, answerDelivered: true, prints: 2 }), /Confirmed prints · 2/)
  }
  finally { await server.close() }
})
