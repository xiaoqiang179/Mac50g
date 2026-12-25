import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadHandbook } from '../../packages/mac50g-agent/dist/src/handbook.js'
import { outputLimit } from '../../packages/mac50g-agent/dist/src/providers/sdk.js'
import { meteredFlash } from '../flash.mjs'
import { withHost } from '../host.mjs'
import { modes, policy, selected, suites } from './cases.mjs'
import { checkMaterial, digest, trial } from './trial.mjs'
import { report, rowKey } from './report.mjs'

const tools = fileURLToPath(new URL('../../', import.meta.url))
const runs = join(tools, 'evals/runs')
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const create = (file, value) => writeFileSync(file, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 })

export function parse([action, name, flag, option, argument, ...rest]) {
  if (!name || !/^[\w-]{1,64}$/.test(name)) throw Error('需要实验名')
  if (action === '--report' && !flag) return { name }
  const suite = flag === '--rom' ? 'rom' : flag === '--no-device' ? 'disabled' : undefined
  if (action !== '--live' || !suite || rest.length || (option && !argument)) throw Error('需要显式 --live 和有效分组')
  if (!option) return { name, suite }
  if (option === '--ids') {
    const ids = argument.split(',')
    selected(suite, ids)
    return { name, suite, ids }
  }
  if (option === '--limit' && /^[1-9]\d*$/.test(argument) && Number(argument) <= suites[suite].length) {
    return { name, suite, limit: Number(argument) }
  }
  throw Error('只接受 --ids 题号列表 或 --limit 正整数')
}

// 版本号用于追溯，另核实实际运行的 JS，避免同一实验悄悄拼接两种构建。
function version() {
  const roots = ['packages/shared/dist/src', 'packages/mac50g-agent/dist/src', 'packages/mac50g-mcp/dist/src',
    'evals/rollout', 'evals/sequence']
  const files = ['evals/metrics.mjs', 'evals/flash.mjs', 'evals/host.mjs', 'ai-assistant/knowledge-base/original-query.mjs',
    ...roots.flatMap(dir => readdirSync(join(tools, dir), { recursive: true })
      .filter(f => /\.m?js$/.test(f)).map(f => join(dir, f)))]
  return { head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tools, encoding: 'utf8' }).trim(),
    code: digest(files.sort().map(file => [file, digest(readFileSync(join(tools, file), 'utf8'))])) }
}

function records(path) {
  const rows = []
  for (const [suite, tasks] of Object.entries(suites)) for (const { id } of tasks) for (const mode of modes) {
    const file = join(path, rowKey(suite, id, mode) + '.json')
    if (existsSync(file)) rows.push(read(file))
  }
  return rows
}

export async function runPairs({ path, suite, ids, limit = Infinity, build, createMeter,
    load = loadHandbook, run = trial, workers = [undefined], progress = () => {} }) {
  const snapshot = { build, policy, cases: digest(suites) }
  const manifest = join(path, 'conditions.json')
  if (!existsSync(manifest)) create(manifest, snapshot)
  const saved = read(manifest)
  if (saved.build.code !== build.code || saved.cases !== snapshot.cases ||
      digest(saved.policy) !== digest(snapshot.policy)) throw Error('条件发生变化，请分开报告')
  const rows = records(path)
  const pending = new Set(report(rows).pending)
  const queue = selected(suite, ids).filter(t => modes.some(m => pending.has(rowKey(suite, t.id, m)))).slice(0, limit)
  let stopped
  let loading = Promise.resolve()
  async function pair(task, scratch) {
    const todo = modes.filter(mode => pending.has(rowKey(suite, task.id, mode)))
    // 本机向量模型串行加载，避免五个 Python 进程同时占用统一内存。
    const query = loading.then(() => stopped ? null : load(task.query))
    loading = query.then(() => {}, () => {})
    const context = await query
    if (stopped) return
    const { hash } = checkMaterial(context)
    if (rows.some(r => r.id === task.id && r.material.hash !== hash)) throw Error('检索材料已更改')
    for (const mode of todo) {
      if (stopped) return
      let upperMicroYuan = 0
      const provider = createMeter(delta => { upperMicroYuan += delta })
      provider.checkBudget()
      const key = rowKey(suite, task.id, mode)
      // 中途退出的现场不可自动重跑；已有完成记录只读，断点从下一条未启动记录继续。
      const pending = join(path, key + '.started')
      create(pending, { head: build.head })
      let started = false
      const isolated = async (keys, answer) => {
        const enter = (...args) => { started = true; return answer(...args) }
        try { return await withHost(keys, enter, scratch) }
        catch (error) {
          // 只有未交给助手、未发题的建场故障可以另开隔离宿主。绝不重放任何答题动作。
          if (started) throw error
          return withHost(keys, enter, scratch)
        }
      }
      let row
      try {
        row = await run({ task, mode, suite, provider, context: structuredClone(context), host: isolated })
      } catch (error) {
        if (suite === 'rom' && !started && !upperMicroYuan && run === trial) unlinkSync(pending)
        throw error
      }
      if (row.material.hash !== hash || row.id !== task.id || row.mode !== mode || row.suite !== suite) {
        throw Error('证据与题号、材料或路径不符')
      }
      row.live = run === trial && load === loadHandbook && provider.name === policy.provider &&
        provider.model === policy.model
      row.upperMicroYuan = upperMicroYuan
      row.head = build.head
      const file = join(path, key + '.json')
      create(file + '.tmp', row)
      renameSync(file + '.tmp', file)
      unlinkSync(pending)
      rows.push(row)
      progress(row)
      if (row.trace.error === 'budget' || row.trace.stop && row.trace.stop !== 'request_limit' ||
          row.trace.error === 'model_request_failed') throw Error('预算、模型或出站核对异常')
    }
  }
  // 同一实验只开一个进程，内存中按题分配独立 SwiftPM 目录。出错等在途宿主清理后再解锁。
  await Promise.all(workers.map(async scratch => {
    try {
      while (!stopped && queue.length) await pair(queue.shift(), scratch)
    } catch (error) { stopped ??= error }
  }))
  if (stopped) throw stopped
  return report(rows)
}

async function main(args) {
  const options = parse(args)
  const path = join(runs, 'paired-' + options.name)
  if (!options.suite) {
    console.log(JSON.stringify(report(records(path)), null, 2))
    return
  }
  if (outputLimit !== policy.maxOutput) throw Error('输出预算已变化')
  const build = version()
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const lock = join(path, 'active')
  create(lock, { pid: process.pid })
  try {
    const apiKey = process.env.DEEPSEEK_API_KEY?.trim() ||
      readFileSync(join(tools, '../deepseek-apikey.txt'), 'utf8').trim()
    if (!apiKey || /\s/.test(apiKey)) throw Error('凭据格式不正确')
    const createMeter = onCharge => meteredFlash({ apiKey, path, yuan: policy.yuan, onCharge })
    const dirs = process.env.MAC50G_ROLLOUT_SCRATCH_PATHS
    const workers = dirs ? dirs.split(delimiter).map(p => realpathSync(p)) : [undefined]
    if (new Set(workers).size !== workers.length || workers.length > 5) throw Error('请提供至多五个独立构建目录')
    const file = join(path, 'budget.json')
    const balance = () => existsSync(file) ? read(file).upper : 0
    const summary = await runPairs({ ...options, path, build, createMeter, workers,
      progress: ({ id, mode, grade, metrics }) => console.log(id, mode, grade, metrics.requests, balance()) })
    console.log(JSON.stringify(summary, null, 2))
    if (!summary.pending.length && !summary.passed) process.exitCode = 1
  } finally {
    unlinkSync(lock)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    // 供应商失败可能含请求片段，终端只返回白名单错误类别。
    console.error('配对评测中止', error.reason ?? error.code ?? error.name)
    process.exitCode = 1
  })
}
