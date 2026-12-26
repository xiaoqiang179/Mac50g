// Use only redacted historical data. Exclude archived scripts, prompts, model conclusions, and reasoning text from recomputation.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { cases, version } from './cases.mjs'
import { scoreCase } from './score.mjs'

// Freeze first-pass misses and recoveries separately in Q01–Q16 order. A gain on one case cannot offset a regression on another.
const groups = [
  { name: 'Codex, mixed array', dir: '', misses: [], fixed: [], counts: '4444444444444444',
    mcp: 897, keys: 530 },
  { name: 'DeepSeek, mixed array, reasoning on', dir: 'baseline/thinking/', misses: [7], fixed: [], counts: '2222223222222222',
    mcp: 1074, keys: 551, tokens: [120664, 26766, 25600, 59520] },
  { name: 'DeepSeek, option 3, reasoning on', dir: 'enabled/', misses: [3, 12, 15], fixed: [12], counts: '2222222222232222',
    mcp: 870, keys: 503, tokens: [121657, 24547, 23270, 61440], truncated: 2 },
  { name: 'DeepSeek, mixed array, reasoning off', dir: 'baseline/', misses: [1, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14, 15, 16],
    fixed: [11, 12], counts: '2223323323333333', mcp: 632, keys: 246, tokens: [162743, 1337, 0, 100096] },
  { name: 'DeepSeek, option 3, reasoning off', dir: 'disabled/', misses: [3, 8, 12, 13, 14, 15, 16], fixed: [8],
    counts: '2222222322233223', mcp: 882, keys: 438, tokens: [136927, 1487, 0, 76288] },
]

export function archive(file) {
  // Read only fixed entries without extracting to the workspace. Reject missing, duplicate, or oversized files.
  const unzip = (...args) => execFileSync('unzip', args, { encoding: 'utf8', maxBuffer: 2 ** 21 })
  const path = resolve(file)
  const names = unzip('-Z1', path).trim().split('\n')
  const files = new Set(names)
  if (files.size !== names.length) throw Error('Duplicate evidence file')
  return {
    files,
    lcd(name) {
      if (!files.has(name)) return null
      if (!/^enabled\/Q\d{2}\.[12]\.png$/.test(name)) throw Error('Invalid LCD filename')
      const data = execFileSync('unzip', ['-p', path, name], { maxBuffer: 2 ** 21 }).toString('base64')
      return { type: 'image', mediaType: 'image/png', data }
    },
    read(name) {
      if (!files.has(name)) throw Error('Missing evidence ' + name)
      try {
        return JSON.parse(unzip('-p', path, name))
      } catch {
        throw Error('Could not read evidence ' + name)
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
    isDeepStrictEqual(edges, attempts.at(-1).edges), id + ' lacks a complete trace')
  check(calls.at(-1)?.name === 'unlock_input' && !calls.some(c => c.error) &&
    calls.filter(c => c.name === 'press_keys').length === attempts.flatMap(t => t.steps).length,
    id + ' MCP trace mismatch')
}

// The four Codex responses include retrieval and recording conclusions. Count every DeepSeek response, including truncations and final answers.
function responses(zip, prefix, attempts) {
  const files = [...zip.files].filter(f => f.startsWith(prefix + '.') && f.endsWith('.response.json'))
  check(files.length === attempts + 1, prefix + ' response count does not match the number of attempts')
  return files.map((_, i) => {
    const r = zip.read(prefix + '.' + (i + 1) + '.response.json')
    check(r.requested === 'deepseek-v4-flash' && r.returned === 'deepseek-flash' &&
      ['stop', 'length'].includes(r.finish), prefix + ' model or response status mismatch')
    const u = r.usage
    const tokens = [u.prompt_tokens, u.completion_tokens, u.completion_tokens_details.reasoning_tokens,
      u.prompt_cache_hit_tokens]
    check(tokens.every(n => Number.isSafeInteger(n) && n >= 0) && u.total_tokens === tokens[0] + tokens[1],
      prefix + ' missing usage')
    return { truncated: r.finish === 'length', tokens }
  })
}

export function audit(codexPath, deepseekPath) {
  const codex = archive(codexPath), deepseek = archive(deepseekPath)
  const counts = codex.read('counts.json')
  const material = codex.read('retrieval.json')
  const queries = cases.map(({ id, query }) => ({ id, q: query }))
  check(isDeepStrictEqual(counts.map(r => r.id), cases.map(c => c.id)) &&
    isDeepStrictEqual(material.map(r => r.id), cases.map(c => c.id)), 'Incomplete case IDs')
  return groups.map(({ name, dir, misses, fixed, counts: expected, ...totals }) => {
    const zip = dir ? deepseek : codex
    check(isDeepStrictEqual(zip.read(dir + 'cases.json'), queries) &&
      isDeepStrictEqual(zip.read(dir + 'retrieval.json'), material), name + ' request or reference material mismatch')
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
        name + ' ' + id + ' differs from the baseline, first pass ' + first.ok + ', final ' + last.ok + ', responses ' + count +
        ', checks ' + [...new Set([...first.errors, ...last.errors])].join(', '))
      return { count, first: first.ok, last: last.ok, replies, mcp: record.calls.length,
        keys: record.edges.filter(e => e.down).length }
    })
    const sum = field => rows.reduce((s, r) => s + Number(r[field]), 0)
    const replies = rows.flatMap(r => r.replies)
    const tokens = totals.tokens?.map((_, i) => replies.reduce((s, r) => s + r.tokens[i], 0))
    const truncated = replies.filter(r => r.truncated).length
    check(sum('mcp') === totals.mcp && sum('keys') === totals.keys &&
      isDeepStrictEqual(tokens, totals.tokens) && truncated === (totals.truncated ?? 0), name + ' count mismatch')
    return { name, first: sum('first'), final: sum('last'), responses: sum('count'),
      mcp: sum('mcp'), keys: sum('keys'), truncated: dir ? truncated : null,
      tokens: tokens ? { input: tokens[0], output: tokens[1], reasoning: tokens[2], cached: tokens[3] } : null }
  })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    check(process.argv.length === 4, 'Supply two evidence archives in order, Codex and the combined DeepSeek archive')
    console.log(JSON.stringify({ version, cases: cases.length, groups: audit(...process.argv.slice(2)) }, null, 2))
  } catch (error) {
    console.error('Recalculation failed', error.message)
    process.exitCode = 1
  }
}
