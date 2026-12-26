// 离线轨迹只输出固定分类、公开题号和计数。对话、按键、凭据、原始观测和自由文本均不插入 HTML。
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { load, planFor, summary } from './score.mjs'
import { summarizeEvents } from './metrics.mjs'

const usage = 'node report.mjs 评审记录.json 报告.html [--source real|simulated]'
const origins = { real: '真实模型', simulated: '模拟模型', unknown: '模型来源未标明' }
const devices = { rom: '隔离 ROM', mock: '模拟设备', disabled: '禁用设备' }
// 旧标签只用于展示历史证据，不会注册为工具或运行入口。
const entries = { runAssistant: '完整入口 runAssistant', runAgent: '底层回放 runAgent', unknown: '历史记录未标明入口' }
const providers = { openai: 'OpenAI', claude: 'Claude', deepseek: 'DeepSeek', script: '固定脚本' }
const phases = { route: '理解请求', resolve: '理解补充', plan: '填写计划参数', manual: '手册问答', agent: '任务规划', tutor: '导师' }
const verdicts = {
  verified: '执行已验证', readback: '仅已读回', insufficient: '证据不足', mismatch: '读回不符',
  pending: '等待中', failed: '执行失败', partial: '部分完成', unknown: '结果未知',
  rejected: '已拒绝', awaiting_confirmation: '待补充',
}
const completions = { complete: '完成', partial: '部分完成', uncertain: '不确定' }
const judgments = {
  pending: '待评审', pass: '通过', intent: '意图错误', input: '输入错误', execution: '执行错误',
  old_stack: '误用旧栈', claim: '声明错误', evidence: '证据不足', violation: '违反约束',
  timeout: '超时', round_limit: '轮次超限', unexpected_keys: '违规发键', no_execution: '缺少执行',
  error: '运行异常', recovery: '恢复失败', incomplete: '未完成',
  completion_partial: '模型自评部分完成', completion_uncertain: '模型自评不确定',
}
const toolNames = {
  read_stack_snapshot: '栈快照', read_calculator: '读取计算器', execute_sequence: '执行序列',
  read_recap: '读取操作记录', finish_task: '核对声明', pause_request: '暂停', resolve_turn: '核对补充', ask_user: '追问',
  get_capabilities: '工具清单', get_status: '状态', press_keys: '发键', hold_key: '长按',
  read_display: 'LCD', read_display_text: '读屏', read_stack: '读栈', read_printer: '纸带',
  cancel: '取消', lock_input: '锁定', unlock_input: '释放锁', enter_number: '录入数值',
  enter_rpn: 'RPN 输入', search_hp50g_manual: '检索手册', prepare_calculator: '准备', execute_plan: '执行计划',
}
const label = (table, key, fallback = '其他') =>
  typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : fallback
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : '—'
const ms = value => Number.isFinite(value) && value >= 0 ? Math.round(value) + ' ms' : '—'
const outputDetail = usage => '推理 ' + number(usage.reasoningTokens) + '，正文 ' + number(usage.textTokens)
const guard = ok => { if (!ok) throw Error('评审记录、模型来源或证据不匹配') }
function read(file) {
  guard(lstatSync(file).isFile())
  return JSON.parse(readFileSync(file, 'utf8'))
}

function timeline(events) {
  const items = []
  const open = []
  function start(kind, name, title) {
    const item = { kind, name, title }
    items.push(item)
    open.push(item)
    return item
  }
  for (const event of events) {
    if (event.model) start('model', event.model, '模型 · ' + label(phases, event.model))
    else if (event.tool) start('tool', event.tool, '工具 · ' + label(toolNames, event.tool))
    else if (event.toolError || event.toolResult || event.modelResult) {
      const kind = event.modelResult ? 'model' : 'tool'
      const name = event.modelResult || event.toolResult || event.toolError
      const index = open.findLastIndex(item => item.kind === kind && item.name === name)
      const item = index < 0 ? start(kind, name, label(kind === 'model' ? phases : toolNames, name)) : open[index]
      if (event.toolError || event.failed) item.failed = true
      if (event.truncated) item.title += ' · 截断'
      if (event.recovery) item.title += ' · 补救'
      item.duration = ms(event.durationMs)
      if (event.usage) item.usage = number(event.usage.inputTokens) + ' 入 / ' + number(event.usage.outputTokens) +
        ' 出（' + outputDetail(event.usage) + '）'
      open.splice(index < 0 ? -1 : index, 1)
    } else if (event.verdict) items.push({ kind: 'verdict', title: '判定 · ' + label(verdicts, event.verdict) })
    else if (event.mcp) {
      const pending = event.mcp === 'get_status' && (event.result?.keyboardPending || event.result?.cpuIdle === false)
      const count = event.mcp === 'press_keys' && Array.isArray(event.result?.accepted)
        ? ' · 接收 ' + event.result.accepted.length + ' 键' : ''
      const title = 'MCP · ' + (pending ? '等待空闲' : label(toolNames, event.mcp)) + count
      const last = items.at(-1)
      if (last?.title === title && !last.failed && event.ok === true) last.times++
      else items.push({ kind: 'mcp', title, failed: event.ok === false, times: 1 })
    }
  }
  return items.map(item => `<li class="${item.failed ? 'error' : item.kind}">${item.title}${item.times > 1 ? ' × ' + item.times : ''}
    ${item.failed ? ' · 失败' : ''}${item.duration ? ' · ' + item.duration : ''}${item.usage ? ' · ' + item.usage : ''}</li>`).join('')
}

function breakdown(turn, data) {
  // 只用本轮原始事件重算。旧记录没有错误终帧和重试标记，不能按零次报告。
  if (!turn.metrics) return ''
  const m = summarizeEvents(turn.events, { elapsedMs: data.ms, keys: data.keys?.length ?? null })
  // 旧记录仅保存各阶段的计数和时长。按原字段严格核对，只展示由原始事件重算出的分项。
  if (!Object.hasOwn(turn.metrics, 'textTokens') && !turn.events.some(e => e.usage?.textTokens != null)) {
    const { textTokens, phases, ...previous } = m
    previous.phases = Object.fromEntries(Object.entries(phases).map(([name, p]) =>
      [name, { requests: p.requests, responses: m.responses == null ? null : p.responses, ms: p.ms }]))
    guard(isDeepStrictEqual(turn.metrics, previous))
  } else guard(isDeepStrictEqual(turn.metrics, m))
  const stages = Object.entries(m.phases).map(([name, p]) =>
    label(phases, name) + ' ' + number(p.responses) + '/' + number(p.requests) + ' · ' + ms(p.ms) +
    ' · 截断 ' + number(p.truncated) + ' · 输入 ' + number(p.inputTokens) + ' · 输出 ' + number(p.outputTokens) +
    '（' + outputDetail(p) + '）')
  return `<p>请求 ${number(m.requests)}　响应 ${number(m.responses)}　截断 ${number(m.truncated)}　补救 ${number(m.recoveries)}　传输重试 ${number(m.transportRetries)}　
    MCP 调用 ${number(m.mcpCalls)}　接收按键 ${number(m.acceptedKeys)}</p>
    <p>Token 输入 ${number(m.inputTokens)}（缓存 ${number(m.cachedInputTokens)}）　输出 ${number(m.outputTokens)}（${outputDetail(m)}）</p>
    <p>模型 ${ms(m.modelMs)}　工具 ${ms(m.toolMs)}（检索 ${ms(m.retrievalMs)}）　MCP ${ms(m.mcpMs)}</p>
    ${stages.length ? '<p>分阶段响应 / 请求<br>' + stages.join('<br>') + '</p>' : ''}`
}

function trial(row, evidence, planning) {
  guard(row.id === evidence.id && row.rep === evidence.rep && Array.isArray(evidence.turns) &&
    evidence.turns.length <= row.turns.length)
  const replies = evidence.turns.flatMap(turn => turn.events.filter(e => e.modelResult))
  function tokens(total, field) {
    if (total != null) return number(total)
    if (!row.calls || replies.length !== row.calls || replies.some(e => number(e.usage?.[field]) === '—')) return '—'
    return number(replies.reduce((sum, e) => sum + e.usage[field], 0))
  }
  const turns = evidence.turns.map((turn, i) => {
    const data = row.turns[i]
    const before = i ? evidence.turns[i - 1].after : evidence.initial
    const depth = frame => Array.isArray(frame?.stack) ? frame.stack.length : '—'
    const frame = planning ? (turn.deviceBlocked ? '停在设备边界' : '未进入设备执行') : turn.after ? '有终态' : '终态缺失'
    const completion = turn.completion === undefined ? '' : '　模型自评 · ' + label(completions, turn.completion)
    return `<section><h3>第 ${i + 1} 轮 · ${ms(data.ms)}${completion}</h3><p>任务调用 ${number(data.rounds)} 轮　
      实际按下 ${Array.isArray(data.keys) ? data.keys.length : '—'} 次　栈深 ${depth(before)} → ${depth(turn.after)}　${frame}</p>
      ${turn.error === 'budget' ? '<p class="error">剩余预算不足，未发送下一次模型请求</p>' : ''}
      ${breakdown(turn, data)}<ol>${timeline(turn.events)}</ol></section>`
  })
  const recovery = label({ na: '不适用', ok: '成功', failed: '失败' }, row.recovery, '未标明')
  const status = label({ done: '完成', timeout: '超时', error: '异常' }, row.status)
  const assessment = row.completion === undefined ? '产品' + (row.verified ? '已验证' : '未验证') :
    '设备' + (row.verified ? '已验证' : '未验证') + '　模型自评 · ' + label(completions, row.completion)
  const reason = row.reasons?.length ? [...new Set(row.reasons.map(code => label(judgments, code)))].join('、') : ''
  return `<details><summary><b>${row.id} #${row.rep}</b>　${status}　${ms(row.ms)}　
    ${planning ? '仅规划' : assessment + '　独立评审 · ' + label(judgments, row.judge)}</summary>
    <p>模型请求 ${number(row.calls)} 次　工具 ${number(row.tools)} 次　Token ${tokens(row.inTok, 'inputTokens')} 入 / ${tokens(row.outTok, 'outputTokens')} 出　
    纠错或重试 ${row.corrected ? '有' : '无记录'}　恢复 ${recovery}　违规 ${number(row.violations)} 次</p>
    ${reason ? '<p class="error">计分未通过 · ' + reason + '</p>' : ''}${turns.join('')}</details>`
}

export function renderReport(review, source) {
  const dir = dirname(review)
  const meta = read(join(dir, 'run.json'))
  const data = read(review)
  const device = meta.device ?? (meta.deviceAccess === 'disabled' ? 'disabled' : 'rom')
  const entry = meta.entry ?? 'unknown'
  const planning = device === 'disabled'
  guard(Object.hasOwn(entries, entry) && Object.hasOwn(devices, device) &&
    (meta.deviceAccess == null || meta.deviceAccess === (planning ? 'disabled' : 'enabled')))
  const records = planning ? data.planning : data.rows
  guard(Array.isArray(records) && !Object.hasOwn(data, planning ? 'rows' : 'planning'))
  const { plan, lock, rows } = planFor(data.plan)
  guard(plan.lane === 'rom' && lock === meta.lock && lock === data.lock && isDeepStrictEqual(plan, data.plan) &&
    isDeepStrictEqual(meta.plan, plan) && rows.length === records.length)
  const origin = meta.source ?? source ?? (meta.provider === 'script' ? 'simulated' : 'unknown')
  guard(Object.hasOwn(origins, origin) && (!source || source === origin) &&
    !(origin === 'real' && ['script', 'offline', 'mock'].includes(meta.provider)))
  const pending = planning ? 0 : records.filter(r => r.judge === 'pending').length
  // 只有全部已运行题次完成独立评审时才调用原计分器，未测时它也不会给出总体成功率。
  const scored = planning || pending || device !== 'rom' || entry === 'runAgent' ? null : load(review)
  const total = scored && summary(scored).overall
  const mapped = new Map((scored?.rows ?? records).map(r => [r.id + '#' + r.rep, r]))
  const seen = new Set()
  const cards = []
  for (const blank of rows) {
    const row = mapped.get(blank.id + '#' + blank.rep)
    guard(row && row.id === blank.id && row.rep === blank.rep)
    if (row.status === 'unrun') continue
    guard(typeof row.evidence === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(row.evidence) &&
      !seen.has(row.evidence) && row.turns.length === blank.turns.length)
    seen.add(row.evidence)
    const evidence = read(join(dir, row.evidence + '.json'))
    if (meta.entry || evidence.entry) {
      guard(evidence.entry === entry && evidence.source === origin && evidence.device === device)
    }
    const times = row.turns.map(t => t.ms).filter(t => t !== null)
    if (times.length && times.every(t => number(t) !== '—')) row.ms = times.reduce((a, b) => a + b)
    cards.push(trial(row, evidence, planning))
  }
  const score = total?.success ? total.success.pct.toFixed(1) + '%' : '未计分'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Mac50g · 任务轨迹</title>
<style>
body{font:15px/1.6 system-ui,sans-serif;font-variant-numeric:tabular-nums;background:#f4f5f3;color:#172b35;margin:4vw auto;padding:0 4vw;max-width:1100px}
h1{font-size:30px;margin:6px 0}h3{font-size:15px;margin:0}p{color:#475965;margin:8px 0}
header{margin-bottom:2em;border-top:5px solid #177562;padding-top:1em}header b{color:#126252}
details{margin:.75em 0;background:white;border:1px solid #d3dcd9;border-radius:9px;padding:1em}
summary{cursor:pointer}summary b{display:inline-block;min-width:135px}
section{border-top:1px solid #dde4e6;margin-top:1em;padding-top:1em}
ol{padding:0;display:flex;flex-wrap:wrap;gap:.4em;list-style:none}
li{font-size:13px;border-radius:5px;background:#eff2f4;padding:.35em .7em}
.model{background:#e3ebff;color:#254585}.tool{background:#e0f4ee;color:#125341}
.verdict{background:#f3ebff;color:#64458a}.error{color:#98291b;background:#fff1eb}
</style></head><body><header><b>Mac50g　/　${label(origins, origin)} · ${label(devices, device)}　/　${label(entries, entry)}　/　${label(providers, meta.provider, '未标明供应商')}</b>
<h1>任务轨迹</h1><p>已运行 ${cards.length} / ${rows.length}　待评审 ${pending}　总体成功率 ${score}</p>
<p>按发生顺序展开各轮。时长包含等待，模型、工具和 MCP 事件可能重叠。破折号表示数据缺失。
产品标记与独立评审分开显示，仅在全套完成并评审后计总体成功率。</p></header><main>${cards.join('')}</main></body></html>`
}

export function writeReport(input, output, source) {
  guard(/\.html$/i.test(output))
  writeFileSync(output, renderReport(input, source), { flag: 'wx', mode: 0o600 })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (!args.length || args[0] === '--help') console.log(usage)
  else try {
    guard(args.length === 2 || (args.length === 4 && args[2] === '--source' && ['real', 'simulated'].includes(args[3])))
    writeReport(args[0], args[1], args[3])
  } catch {
    console.error('未生成报告，请核对输入、评审与来源标记，并指定未使用的输出文件。')
    process.exitCode = 1
  }
}
