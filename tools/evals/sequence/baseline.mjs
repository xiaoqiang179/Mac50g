// 只读取已脱敏的历史数据。压缩包附带的脚本、提示词、模型结论和推理正文均不参与复算。
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { cases, version } from './cases.mjs'
import { scoreCase } from './score.mjs'

// 首轮失分和补救成功分开冻结，不能用另一题的进步抵消退步。计数顺序与 Q01–Q16 一致。
const groups = [
  { name: 'Codex 混合', dir: '', misses: [], fixed: [], counts: '4444444444444444',
    mcp: 897, keys: 530 },
  { name: '混合 思考', dir: 'baseline/thinking/', misses: [7], fixed: [], counts: '2222223222222222',
    mcp: 1074, keys: 551, tokens: [120664, 26766, 25600, 59520] },
  { name: '方案三 思考', dir: 'enabled/', misses: [3, 12, 15], fixed: [12], counts: '2222222222232222',
    mcp: 870, keys: 503, tokens: [121657, 24547, 23270, 61440], truncated: 2 },
  { name: '混合 非思考', dir: 'baseline/', misses: [1, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14, 15, 16],
    fixed: [11, 12], counts: '2223323323333333', mcp: 632, keys: 246, tokens: [162743, 1337, 0, 100096] },
  { name: '方案三 非思考', dir: 'disabled/', misses: [3, 8, 12, 13, 14, 15, 16], fixed: [8],
    counts: '2222222322233223', mcp: 882, keys: 438, tokens: [136927, 1487, 0, 76288] },
]

export function archive(file) {
  // 只读固定成员，不解压到工作区。拒绝缺件、重复条目和超出上限的文件。
  const unzip = (...args) => execFileSync('unzip', args, { encoding: 'utf8', maxBuffer: 2 ** 21 })
  const path = resolve(file)
  const names = unzip('-Z1', path).trim().split('\n')
  const files = new Set(names)
  if (files.size !== names.length) throw Error('重复的证据文件')
  return {
    files,
    lcd(name) {
      if (!files.has(name)) return null
      if (!/^enabled\/Q\d{2}\.[12]\.png$/.test(name)) throw Error('无效的 LCD 文件名')
      const data = execFileSync('unzip', ['-p', path, name], { maxBuffer: 2 ** 21 }).toString('base64')
      return { type: 'image', mediaType: 'image/png', data }
    },
    read(name) {
      if (!files.has(name)) throw Error('缺少证据 ' + name)
      try {
        return JSON.parse(unzip('-p', path, name))
      } catch {
        throw Error('无法读取证据 ' + name)
      }
    },
  }
}

function check(condition, message) {
  if (!condition) throw Error(message)
}

export function checkRecord(record, id) {
  const { attempts, calls, edges } = record
  check(record.id === id && !!record.finished && [1, 2].includes(attempts.length) &&
    isDeepStrictEqual(edges, attempts.at(-1).edges), id + ' 缺少完整轨迹')
  check(calls.at(-1)?.name === 'unlock_input' && !calls.some(c => c.error) &&
    calls.filter(c => c.name === 'press_keys').length === attempts.flatMap(t => t.steps).length,
    id + ' MCP 轨迹不匹配')
}

// Codex 的四次响应包括查资料和登记结论。DeepSeek 则逐个读取实际响应，包含截断及最终答复。
function responses(zip, prefix, attempts) {
  const files = [...zip.files].filter(f => f.startsWith(prefix + '.') && f.endsWith('.response.json'))
  check(files.length === attempts + 1, prefix + ' 响应数和提交轮次不符')
  return files.map((_, i) => {
    const r = zip.read(prefix + '.' + (i + 1) + '.response.json')
    check(r.requested === 'deepseek-v4-flash' && r.returned === 'deepseek-flash' &&
      ['stop', 'length'].includes(r.finish), prefix + ' 模型或响应状态不符')
    const u = r.usage
    const tokens = [u.prompt_tokens, u.completion_tokens, u.completion_tokens_details.reasoning_tokens,
      u.prompt_cache_hit_tokens]
    check(tokens.every(n => Number.isSafeInteger(n) && n >= 0) && u.total_tokens === tokens[0] + tokens[1],
      prefix + ' 用量缺失')
    return { truncated: r.finish === 'length', tokens }
  })
}

export function audit(codexPath, deepseekPath) {
  const codex = archive(codexPath), deepseek = archive(deepseekPath)
  const counts = codex.read('counts.json')
  const material = codex.read('retrieval.json')
  const queries = cases.map(({ id, query }) => ({ id, q: query }))
  check(isDeepStrictEqual(counts.map(r => r.id), cases.map(c => c.id)) &&
    isDeepStrictEqual(material.map(r => r.id), cases.map(c => c.id)), '题号不完整')
  return groups.map(({ name, dir, misses, fixed, counts: expected, ...totals }) => {
    const zip = dir ? deepseek : codex
    check(isDeepStrictEqual(zip.read(dir + 'cases.json'), queries) &&
      isDeepStrictEqual(zip.read(dir + 'retrieval.json'), material), name + ' 题面或材料不一致')
    const rows = cases.map(({ id }, i) => {
      const prefix = dir + id
      const record = zip.read(prefix + '.record.json')
      checkRecord(record, id)
      const first = scoreCase(record, 1)
      const last = scoreCase(record)
      const replies = dir ? responses(zip, prefix, record.attempts.length) : []
      const count = dir ? replies.length : counts[i].count
      const passed = !misses.includes(i + 1)
      check(first.ok === passed && last.ok === (passed || fixed.includes(i + 1)) && count === Number(expected[i]),
        name + ' ' + id + ' 与旧版不符，首轮 ' + first.ok + '，最终 ' + last.ok + '，响应 ' + count +
        '，检查项 ' + [...new Set([...first.errors, ...last.errors])].join('、'))
      return { count, first: first.ok, last: last.ok, replies, mcp: record.calls.length,
        keys: record.edges.filter(e => e.down).length }
    })
    const sum = field => rows.reduce((s, r) => s + Number(r[field]), 0)
    const replies = rows.flatMap(r => r.replies)
    const tokens = totals.tokens?.map((_, i) => replies.reduce((s, r) => s + r.tokens[i], 0))
    const truncated = replies.filter(r => r.truncated).length
    check(sum('mcp') === totals.mcp && sum('keys') === totals.keys &&
      isDeepStrictEqual(tokens, totals.tokens) && truncated === (totals.truncated ?? 0), name + ' 计数不符')
    return { name, first: sum('first'), final: sum('last'), responses: sum('count'),
      mcp: sum('mcp'), keys: sum('keys'), truncated: dir ? truncated : null,
      tokens: tokens ? { input: tokens[0], output: tokens[1], reasoning: tokens[2], cached: tokens[3] } : null }
  })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    check(process.argv.length === 4, '需要两个证据包路径，依次为 Codex、DeepSeek 两版合并包')
    console.log(JSON.stringify({ version, cases: cases.length, groups: audit(...process.argv.slice(2)) }, null, 2))
  } catch (error) {
    console.error('复算失败', error.message)
    process.exitCode = 1
  }
}
