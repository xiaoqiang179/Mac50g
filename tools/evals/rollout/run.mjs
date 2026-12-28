import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadHandbook } from '../../packages/mac50g-agent/dist/src/handbook.js'
import { outputLimit } from '../../packages/mac50g-agent/dist/src/providers/sdk.js'
import { meteredFlash } from '../flash.mjs'
import { pairedModes, rolloutPlan, selected } from './cases.mjs'
import { checkMaterial, digest, trial } from './trial.mjs'
import { gradeForDisplay, report, rowKey } from './report.mjs'

const mode = 'sequence'
const tools = fileURLToPath(new URL('../../', import.meta.url))
const runs = join(tools, 'evals/runs')
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const create = (file, value) => writeFileSync(file, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 })

export function parse([action, name, ...flags]) {
  if (!name || name === '--english' || !/^[\w-]{1,64}$/.test(name)) throw Error('Provide a valid experiment name')
  const english = flags.at(-1) === '--english'
  if (english) flags.pop()
  const batch = english ? { name, english } : { name }
  if (action === '--report' && !flags.length) return batch
  const [flag, option, argument] = flags
  const suite = flag === '--rom' ? 'rom' : flag === '--no-device' ? 'disabled' : undefined
  if (action !== '--live' || !suite || ![1, 3].includes(flags.length)) throw Error('Specify --live and a valid evaluation group')
  if (flags.length === 1) return { ...batch, suite }
  if (option === '--ids') {
    const ids = argument.split(',')
    selected(suite, ids, english)
    return { ...batch, suite, ids }
  }
  if (option === '--limit' && /^[1-9]\d*$/.test(argument) && Number(argument) <= selected(suite, undefined, english).length) {
    return { ...batch, suite, limit: Number(argument) }
  }
  throw Error('Specify --ids with a comma-separated list of case IDs or --limit with a positive integer')
}

// Record the commit for provenance and fingerprint the running JavaScript so the experiment cannot mix builds.
function version() {
  const roots = ['packages/shared/dist/src', 'packages/mac50g-agent/dist/src', 'packages/mac50g-mcp/dist/src',
    'evals/rollout', 'evals/sequence']
  const files = ['evals/metrics.mjs', 'evals/flash.mjs', 'evals/host.mjs', 'ai-assistant/knowledge-base/original-query.mjs',
    ...roots.flatMap(dir => readdirSync(join(tools, dir), { recursive: true })
      .filter(f => /\.m?js$/.test(f)).map(f => join(dir, f)))]
  return { head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tools, encoding: 'utf8' }).trim(),
    code: digest(files.sort().map(file => [file, digest(readFileSync(join(tools, file), 'utf8'))])) }
}

function records(path, suites, modes = [mode]) {
  const rows = []
  for (const [suite, tasks] of Object.entries(suites)) for (const { id } of tasks) for (const key of modes) {
    const file = join(path, rowKey(suite, id, key) + '.json')
    if (existsSync(file)) rows.push(read(file))
  }
  return rows
}

function checkConditions(saved, { policy, suites }, code) {
  if ((code !== undefined && saved.build?.code !== code) || saved.cases !== digest(suites) ||
      digest(saved.policy) !== digest(policy)) throw Error('Experiment conditions changed. Report the runs separately')
}

export function readReport(path, { paired = false, english = false } = {}) {
  const plan = rolloutPlan(english)
  // An English batch always has a manifest. Preserve read-only access to the original unversioned reports.
  if (english && existsSync(path)) checkConditions(read(join(path, 'conditions.json')), plan)
  return report(records(path, plan.suites, paired ? pairedModes : [mode]), { paired, english })
}

export async function runSequence({ path, suite, ids, english = false, limit = Infinity, build, createMeter,
    load = loadHandbook, run = trial, workers = [undefined], progress = () => {} }) {
  const plan = rolloutPlan(english)
  const { policy, suites } = plan
  if (!build?.code) throw Error('Missing evaluation build fingerprint')
  const manifest = join(path, 'conditions.json')
  const rows = records(path, suites)
  if (!existsSync(manifest) && !rows.length) create(manifest, { build, policy, cases: digest(suites) })
  checkConditions(read(manifest), plan, build.code)
  const pending = new Set(report(rows, { english }).pending)
  const queue = selected(suite, ids, english).filter(t => pending.has(rowKey(suite, t.id, mode))).slice(0, limit)
  let stopped
  let loading = Promise.resolve()
  // Freeze each requested query independently. Different tasks may request
  // different sources or proceed without opening the manual at all.
  const materials = new Map()
  function retain({ queryHash, hash }) {
    if (materials.has(queryHash) && materials.get(queryHash) !== hash) throw Error('Retrieved material changed')
    materials.set(queryHash, hash)
  }
  for (const row of rows) {
    if (!Array.isArray(row.material?.lookups)) throw Error('Cannot append to a fixed-material batch')
    for (const result of row.material.lookups) retain(result)
  }
  async function executeTask(task, scratch) {
    const lookups = []
    function lookupHandbook(query, signal) {
      // Serialize only model-selected embedding calls to bound memory across workers.
      const pending = loading.then(async () => {
        if (stopped) throw stopped
        signal?.throwIfAborted()
        const context = await load(query, signal)
        signal?.throwIfAborted()
        const record = { queryHash: digest(query), ...checkMaterial(context) }
        retain(record)
        lookups.push(record)
        return context
      })
      loading = pending.then(() => {}, () => {})
      return pending
    }
    let upperMicroYuan = 0
    const provider = createMeter(delta => { upperMicroYuan += delta })
    provider.checkBudget()
    const key = rowKey(suite, task.id, mode)
    // Keep completed records read-only. Resume from unstarted trials only and never rerun an interrupted trial automatically.
    const pending = join(path, key + '.started')
    create(pending, { head: build.head })
    let started = false
    let row
    try {
      row = await run({ task, mode, suite, english, provider, lookupHandbook, scratch,
        onHostReady: () => { started = true } })
    } catch (error) {
      if (suite === 'rom' && !started && !upperMicroYuan && run === trial) unlinkSync(pending)
      throw error
    }
    if (row.id !== task.id || row.mode !== mode || row.suite !== suite ||
        row.planVersion !== task.planVersion) {
      throw Error('Evidence does not match the case ID or execution path')
    }
    row.material = { lookups }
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
        row.trace.error === 'model_request_failed') throw Error('Budget, model or outbound request check failed')
  }
  // Use one process per experiment and a separate SwiftPM directory per worker. Let active hosts clean up before unlocking.
  await Promise.all(workers.map(async scratch => {
    try {
      while (!stopped && queue.length) await executeTask(queue.shift(), scratch)
    } catch (error) { stopped ??= error }
  }))
  if (stopped) throw stopped
  return report(rows, { english })
}

async function main(args) {
  const options = parse(args)
  const { english } = options
  const { policy } = rolloutPlan(english)
  // The prefix must not collide with any valid batch name under sequence- or paired-.
  const path = join(runs, (english ? 'english-sequence-' : 'sequence-') + options.name)
  const previous = join(runs, 'paired-' + options.name)
  const paired = !english && existsSync(previous)
  if (!options.suite) {
    // Keep historical runs read-only. A new experiment cannot append to them or merge scores from different versions.
    if (paired && existsSync(path)) throw Error('Duplicate batch name. Review the runs separately')
    console.log(JSON.stringify(readReport(paired ? previous : path, { paired, english }), null, 2))
    return
  }
  if (paired) throw Error('Choose a new batch name')
  if (outputLimit !== policy.maxOutput) throw Error('The output token limit changed')
  const build = version()
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const lock = join(path, 'active')
  create(lock, { pid: process.pid })
  try {
    const apiKey = process.env.DEEPSEEK_API_KEY?.trim() ||
      readFileSync(join(tools, '../deepseek-apikey.txt'), 'utf8').trim()
    if (!apiKey || /\s/.test(apiKey)) throw Error('Invalid credential format')
    const createMeter = onCharge => meteredFlash({ apiKey, path, yuan: policy.yuan, onCharge })
    const dirs = process.env.MAC50G_ROLLOUT_SCRATCH_PATHS
    const workers = dirs ? dirs.split(delimiter).map(p => realpathSync(p)) : [undefined]
    if (new Set(workers).size !== workers.length || workers.length > 5) throw Error('Provide up to five distinct build directories')
    const file = join(path, 'budget.json')
    const balance = () => existsSync(file) ? read(file).upper : 0
    const summary = await runSequence({ ...options, path, build, createMeter, workers,
      progress: ({ id, mode, grade, metrics }) => console.log(id, mode, gradeForDisplay(grade), metrics.requests, balance()) })
    console.log(JSON.stringify(summary, null, 2))
    if (!summary.pending.length && !summary.passed) process.exitCode = 1
  } finally {
    unlinkSync(lock)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    // Provider failures can contain parts of the request. Print only approved error categories.
    console.error('Sequence evaluation stopped', error.reason ?? error.code ?? error.name)
    process.exitCode = 1
  })
}
