import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { renderReport, writeReport } from './report.mjs'
import { planFor } from './score.mjs'
import { summarizeEvents } from './metrics.mjs'

const secret = 'SENSITIVE-TEST-ONLY</summary><script>fetch("leak")</script>'

// 仅生成临时合成记录。测试不读取 runs、外部模型、模拟器或用户的证据。
function fixture(t, source = 'simulated') {
  const dir = mkdtempSync(join(tmpdir(), 'mac50g-report-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { plan, lock, rows } = planFor({ suite: 'quick', repeats: 1, version: 'test', env: 'offline' })
  const review = join(dir, 'review.json')
  const output = join(dir, 'report.html')
  const save = () => writeFileSync(review, JSON.stringify({ plan, lock, rows }))
  const meta = { plan, lock, source, provider: source === 'simulated' ? 'script' : 'deepseek', model: secret }
  writeFileSync(join(dir, 'run.json'), JSON.stringify(meta))
  const row = rows[0]
  Object.assign(row, { status: 'done', judge: 'pending', evidence: randomUUID(), recovery: 'na',
    verified: false, corrected: true, calls: 1, tools: 1 })
  Object.assign(row.turns[0], { rounds: 1, ms: 125, keys: ['one', 'six', 'nine', 'squareRoot'] })
  const frame = { text: secret, stack: [{ nibbles: secret, text: secret }], lcd: secret }
  const events = [
    { model: 'agent' }, { modelResult: 'agent', durationMs: 104, usage: { inputTokens: 50, outputTokens: 8 } },
    { tool: 'search_hp50g_manual', args: { query: secret } }, { toolResult: 'search_hp50g_manual', durationMs: 12 },
    { mcp: 'get_status', ok: true, result: { cpuIdle: false } },
    { mcp: 'press_keys', ok: true, request: { keys: [secret] }, result: { accepted: [secret] } },
    { mcp: secret, ok: false }, { model: secret }, { tool: secret }, { toolError: secret }, { verdict: 'mismatch' },
  ]
  const evidence = { id: row.id, rep: row.rep, initial: frame, turns: [{ intent: secret, answer: secret, events, after: frame }] }
  const file = join(dir, row.evidence + '.json')
  writeFileSync(file, JSON.stringify(evidence))
  save()
  return { review, output, file, row, evidence, save }
}

test('待评审仅生成脱敏时间线，不写入自由文本、密钥、键序、位图或证据索引', t => {
  const { review, output, row } = fixture(t)
  writeReport(review, output)
  const html = readFileSync(output, 'utf8')
  for (const text of ['模拟模型', '待评审 1', '未计分', '104 ms', '50 入 / 8 出', '检索手册', '等待空闲',
    '接收 1 键', '实际按下 4 次', '读回不符', '纠错或重试 有', 'default-src \'none\'']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /SENSITIVE|<script|squareRoot|fetch\(/)
  assert.ok(!html.includes(row.evidence))
  assert.equal(statSync(output).mode & 0o077, 0)
  assert.throws(() => writeReport(review, output))
  assert.throws(() => renderReport(review, 'real'))
})

test('独立评审、产品标记和恢复分开列出，未完成全套不报成功率', t => {
  const { review, row, save } = fixture(t, 'real')
  Object.assign(row, { judge: 'input', verified: true, recovery: 'ok', violations: 0 })
  save()
  const html = renderReport(review)
  assert.match(html, /真实模型 · 隔离 ROM/)
  assert.match(html, /产品已验证　独立评审 · 输入错误/)
  assert.match(html, /恢复 成功/)
  assert.match(html, /总体成功率 未计分/)
  assert.doesNotMatch(html, /SENSITIVE/)
})

test('报告分列设备、模型自评和独立评审，不把执行核实当作原题完成', t => {
  const { review, row, file, evidence, save } = fixture(t)
  Object.assign(row, { judge: 'incomplete', verified: true, completion: 'partial', violations: 0 })
  evidence.turns[0].completion = 'partial'
  evidence.turns[0].checks = [{ requirement: secret, status: 'missing', finding: secret, evidence: [] }]
  writeFileSync(file, JSON.stringify(evidence))
  save()
  const html = renderReport(review)
  assert.match(html, /设备已验证　模型自评 · 部分完成　独立评审 · 未完成/)
  assert.match(html, /计分未通过 · 模型自评部分完成/)
  assert.doesNotMatch(html, /SENSITIVE/)
})

test('证据只能来自同目录的常规文件，题次和计划必须一致', t => {
  const { review, row, file, evidence, save } = fixture(t)
  writeFileSync(file, JSON.stringify({ ...evidence, rep: 999 }))
  assert.throws(() => renderReport(review))
  row.evidence = '../other'
  save()
  assert.throws(() => renderReport(review))
  row.evidence = randomUUID()
  symlinkSync(file, join(file, '..', row.evidence + '.json'))
  save()
  assert.throws(() => renderReport(review))
  row.id = 'not-in-the-plan'
  save()
  assert.throws(() => renderReport(review))
})

test('报告拒绝混淆底层回放和完整入口，校验统计并隐藏事件自由文本', t => {
  const { review, file, evidence } = fixture(t)
  const run = join(review, '..', 'run.json')
  const meta = JSON.parse(readFileSync(run, 'utf8'))
  Object.assign(meta, { entry: 'runAgent', device: 'mock' })
  writeFileSync(run, JSON.stringify(meta))
  Object.assign(evidence, { entry: 'runAssistant', source: 'simulated', device: 'mock' })
  const turn = evidence.turns[0]
  turn.metrics = summarizeEvents(turn.events, { elapsedMs: 125, keys: 4 })
  writeFileSync(file, JSON.stringify(evidence))
  assert.throws(() => renderReport(review))
  evidence.entry = meta.entry
  writeFileSync(file, JSON.stringify(evidence))
  const html = renderReport(review)
  assert.match(html, /底层回放 runAgent/)
  assert.doesNotMatch(html, /SENSITIVE|<script|fetch\(/)
  turn.metrics.responses = 12
  writeFileSync(file, JSON.stringify(evidence))
  assert.throws(() => renderReport(review))
})

test('旧证据缺少正文统计仍可核验，历史计数篡改或新记录漏项仍拒绝', t => {
  const { review, file, evidence } = fixture(t)
  const turn = evidence.turns[0]
  turn.events = [{ model: 'agent' }, { modelResult: 'agent', responded: true, durationMs: 104,
    truncated: false, transportRetries: 0, recovery: false, usage: { outputTokens: 8, reasoningTokens: 5 } }]
  turn.metrics = summarizeEvents(turn.events, { elapsedMs: 125, keys: 4 })
  delete turn.metrics.textTokens
  turn.metrics.phases = { agent: { requests: 1, responses: 1, ms: 104 } }
  writeFileSync(file, JSON.stringify(evidence))
  assert.match(renderReport(review), /任务规划 1\/1 · 104 ms · 截断 0 · 输入 — · 输出 8（推理 5，正文 —）/)
  turn.metrics.phases.agent.ms++
  writeFileSync(file, JSON.stringify(evidence))
  assert.throws(() => renderReport(review))
  turn.metrics.phases.agent.ms--
  turn.events[1].usage.textTokens = 3
  writeFileSync(file, JSON.stringify(evidence))
  assert.throws(() => renderReport(review))
})
