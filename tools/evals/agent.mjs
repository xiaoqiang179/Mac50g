// 仅显式 --live 才创建外部模型。固定脚本试验从测试注入 provider。
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { inflateSync } from 'node:zlib'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { deviceDisabled } from '../packages/mac50g-agent/dist/src/agent.js'
import { loadHandbook } from '../packages/mac50g-agent/dist/src/handbook.js'
import { isTrialProvider } from '../packages/mac50g-agent/dist/src/sequence/dialogue.js'
import { compileSequence } from '../packages/mac50g-agent/dist/src/sequence/compile.js'
import { parseLiteral } from '../packages/mac50g-agent/dist/src/sequence/input.js'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { limits, planFor } from './score.mjs'
import { withHost } from './host.mjs'
import { auditedClient, evaluationLog, summarizeEvents } from './metrics.mjs'

function records(file) {
  return new Map(readFileSync(new URL(file, import.meta.url), 'utf8').trim().split('\n')
    .map(line => JSON.parse(line)).map(row => [row.id, row]))
}
const cards = records('cases.jsonl')
const permissions = records('batch-permissions.jsonl')
const paths = records('paths.jsonl')
const frames = records('rom/frames.jsonl')
const idle = s => s.cpuIdle && !s.shutdown && !s.keyboardPending && !s.inputLocked
const nibbleString = item => Array.from(Buffer.from(item.nibblesBase64, 'base64'), n => n.toString(16)).join('')

// 这些额外采样只给评审。它们不参与提示、工具计数或模型的时间预算。
async function sample(client) {
  const call = (name, args = {}) => client.callTool(name, args, AbortSignal.timeout(5000))
  const state = await call('get_status')
  if (!idle(state)) return
  if (!state.stackDepthValid || !Number.isInteger(state.stackDepth) || state.stackDepth > 32) {
    throw Error('无法完整读取评测栈')
  }
  const { pixelsBase64, text } = await call('read_display')
  if (!pixelsBase64) throw Error('未取得 LCD')
  const pixels = Buffer.from(pixelsBase64, 'base64')
  if (pixels.length !== 131 * 80) throw Error('LCD 尺寸不匹配')
  const bits = Buffer.alloc(pixels.length / 8)
  pixels.forEach((p, i) => { if (p) bits[i >> 3] |= 128 >> (i % 8) })
  const stack = []
  for (let level = 1; level <= state.stackDepth; level++) {
    const item = await call('read_stack', { level })
    if (!item.available || !item.nibblesBase64) throw Error('缺少原始栈对象')
    stack.push({ type: item.objectType, text: item.text, nibbles: nibbleString(item) })
  }
  const printer = await call('read_printer')
  const end = await call('get_status')
  if (idle(end) && end.stackDepth === stack.length) {
    return { lcd: bits.toString('base64'), text, stack, printer }
  }
}

async function stable(client) {
  let last
  const until = performance.now() + 6000
  do {
    const frame = await sample(client)
    if (frame && isDeepStrictEqual(last, frame)) return frame
    last = frame
    await delay(150)
  } while (performance.now() < until)
  throw Error('独立读回未稳定或输入锁未释放')
}

function checkStart(id, state) {
  const baseline = frames.get(id).frames[0]
  if (!isDeepStrictEqual(state.stack.map(x => x.nibbles), baseline.rpl)) {
    throw Error(id + ' 初始栈与参考不符')
  }
  if (state.lcd !== inflateSync(Buffer.from(baseline.lcdZ, 'base64')).toString('base64')) {
    throw Error(id + ' 初始 LCD 与参考不符，当前文字 ' + state.text)
  }
  if (!state.printer.available || state.printer.bytes !== 0) throw Error(id + ' 初始纸带不可用或非空')
}

function deviceFor(disabled, host = withHost) {
  return disabled ? 'disabled' : host === withHost ? 'rom' : 'mock'
}

// 题面仅用于核对身份。逐轮权限来自独立测试卡，未授权的轮次一律只读。
export function batchReview(host, id, index, approvals, { pending, depth }) {
  const prompts = cards.get(id)?.prompts
  const expected = prompts?.[index]
  // 仅当本机确实保存上一轮题面时才接受补充后的合并提案。可用权限仍限于当前轮。
  const joined = index > 0 && pending === prompts?.[index - 1] ? pending + '\n' + expected : undefined
  const grant = permissions.get(id)?.turns[index]
  const random = grant?.randomMatrix
  const printing = grant?.printTop
  function allowed({ intent, wake, steps, generations, preservedDepth, task: { permit, goals } }) {
    if ((!grant?.append && !printing) || !expected || !intent || (intent !== expected && intent !== joined) ||
        permit.intent !== intent || wake || !Number.isInteger(depth) || preservedDepth !== depth ||
        permit.stack?.some(s => s.access !== 'read')) return false
    const prints = printing ? [{ kind: 'object', target: { level: 1 } }] : []
    if (!isDeepStrictEqual(permit.prints ?? [], prints) || (printing && goals.length) ||
        !isDeepStrictEqual(permit.generations ?? [], random ? ['RANM'] : [])) return false
    // 只准打印现有栈顶的轮次，不能先计算、删除再假装没有改变终栈。允许等效的分步键序。
    if (printing) {
      const compiled = compileSequence({ steps }, [], permit.maxKeys)
      const actions = compiled.steps?.flatMap(s => s.actions)
      if (actions?.length !== 1 || actions[0].command?.name !== 'PR1') return false
    }
    if (!random) return isDeepStrictEqual(generations, [])
    // 随机矩阵必须由本轮指定尺寸的列表生成，确认该次生成仍在结果来源里。
    function generated(ref) {
      if (ref.cmd !== 'RANM') return ref.args?.some(generated)
      const input = permit.inputs[ref.args[0]?.input - 1]
      const literal = input && parseLiteral(input.value)
      return ref.generation === 1 && literal?.kind === 'list' &&
        isDeepStrictEqual(literal.rows, [random.map(String)]) &&
        isDeepStrictEqual(generations, ['RANM(' + input.value + ')#1'])
    }
    return goals.some(generated)
  }
  return { async confirm(proposal, signal) {
    const accepted = host === withHost && !signal.aborted && !approvals.some(a => a.accepted) && allowed(proposal)
    const { steps, operations, goals, prints, generations, preservedDepth, wake } = proposal
    approvals.push({ accepted, steps, operations, goals, prints, generations, preservedDepth, wake })
    return accepted
  } }
}

export async function trial(task, row, provider, {
  host = withHost, lookupHandbook, sequenceTrial, agentOptions, source = 'simulated',
} = {}) {
  // 序列对照只接受程序注入的脚本供应商。隔离宿主建场也会发键，缺题必须在建场前退出。
  if (sequenceTrial !== undefined && (typeof sequenceTrial !== 'function' || source !== 'simulated'
      || !isTrialProvider(provider.name))) {
    throw Error('序列试验只允许模拟模型')
  }
  const proposals = sequenceTrial && task.prompts.map(intent => {
    const proposal = sequenceTrial(intent)
    if (!proposal) throw Error('未配置本轮序列试验')
    return proposal
  })
  const [maxIterations, timeoutMs] = limits[task.budget]
  const disabled = deviceDisabled(agentOptions)
  let evidence
  const execute = async (client, readKeys) => {
    const initial = disabled ? null : await stable(client)
    if (!disabled) checkStart(task.id, initial)
    evidence = { id: task.id, rep: row.rep, initial, turns: [],
      entry: 'runAssistant', source, device: deviceFor(disabled, host) }
    let offset = 0
    const history = []
    const checkpoint = createCheckpoint()
    Object.assign(row, { judge: 'pending', verified: false, corrected: false, recovery: 'na',
      calls: 0, tools: 0, status: 'done', evidence: randomUUID() })
    for (const [index, intent] of task.prompts.entries()) {
      const metrics = row.turns[index]
      const turn = { intent, events: [], approvals: [], receipts: [] }
      evidence.turns.push(turn)
      const mcp = disabled ? null : auditedClient(client, turn.events)
      metrics.rounds = 0
      row.verified = false
      // 与设备核验一样，汇总行只记录最后一轮，早先各轮的自评留在独立证据中。
      delete row.completion
      const started = performance.now()
      try {
        const result = await runAssistant({
          intent, history, checkpoint, provider,
          ...(proposals ? { sequenceTrial: proposals[index] }
            : { sequenceReview: batchReview(disabled ? undefined : host, task.id, index, turn.approvals, {
              pending: checkpoint.sequenceQuestion()?.original,
              depth: (index ? evidence.turns[index - 1].after : initial)?.stack.length,
            }) }),
          // 实测与应用共用原文库。脚本回放不访问操作者的外置资料和本机模型。
          lookupHandbook: source === 'real' ? loadHandbook : lookupHandbook,
          openCalculator: async () => {
            if (disabled) throw Error('禁用设备时不能打开客户端')
            return mcp
          },
          options: { ...agentOptions, maxIterations, timeoutMs, vision: !disabled },
          log: evaluationLog(turn.events),
          onEvent(event) {
            // 序列投递事件含每步栈和本次纸带，保留供独立判题。另附的 LCD 与锁凭据不在结果中。
            if (event.type === 'tool_result' && event.name === 'execute_sequence') {
              turn.receipts.push(structuredClone(event.result))
            }
            if (event.type === 'cancelled') turn.stop = event.code
          },
        })
        turn.answer = result.answer
        turn.status = result.status
        // 序列循环会把预算拦截或模型故障转成安全答复，评测仍须停下并保留本轮现场。
        if (turn.events.some(e => e.blocked === 'budget')) {
          row.status = 'error'
          turn.error = 'budget'
        } else if (turn.events.some(e => e.modelResult && e.failed && !e.responded)) {
          row.status = 'error'
          turn.error = 'model_request_failed'
        }
        if (disabled) turn.deviceBlocked = result.deviceBlocked === true
        turn.verified = row.verified = result.verified === true
        if (result.completion !== undefined) turn.completion = row.completion = result.completion
        // 逐项说明可能含设备原文，只写入本地证据。评审表和公开报告只使用固定分类。
        if (result.checks) turn.checks = structuredClone(result.checks)
        history.push({ role: 'user', content: intent }, { role: 'assistant', content: result.answer })
      } catch (error) {
        row.status = error.reason === 'timeout' || turn.stop === 'timeout' ? 'timeout' : 'error'
        turn.error = error.reason ?? error.name
        if (Number.isInteger(error.status)) turn.httpStatus = error.status
      } finally {
        metrics.ms = Math.ceil(performance.now() - started)
        // 仅按序列循环标出的纠错请求记重试，按计划追问不算纠错。
        if (turn.events.some(e => e.recovery)) row.corrected = true
        metrics.rounds = turn.events.filter(e => e.model).length
      }
      if (disabled) {
        metrics.keys = []
        if (row.status !== 'done') break
        continue
      }
      try {
        turn.after = await stable(client)
      } catch (error) {
        turn.captureError = error.message
      }
      // 即使读屏失败也要保存实际动作。没有稳定终点时不能保证轨迹完整。
      try {
        const trace = readKeys()
        if (trace.length < offset) throw Error('按键轨迹不完整')
        turn.edges = trace.slice(offset)
        offset = trace.length
        if (turn.after) metrics.keys = turn.edges.filter(x => x.down).map(x => x.key)
      } catch (error) {
        turn.traceError = error.name
      }
      if (!metrics.keys && row.status === 'done') row.status = 'error'
      if (row.status !== 'done') break
    }
  }
  // 宿主建场自身会连接 MCP 并发键，必须在调用 host 之前分流。
  try {
    if (disabled) await execute()
    else await host(paths.get(task.id).setupKeys, execute)
  } catch (error) {
    if (disabled || !evidence) throw error // 建场失败，未发题
    evidence.hostError = error.name
    row.status = 'error'
    for (const metrics of row.turns) metrics.keys = null
  }
  for (const [i, turn] of evidence.turns.entries()) {
    const { ms, keys } = row.turns[i]
    turn.metrics = summarizeEvents(turn.events, { elapsedMs: ms, keys: keys?.length ?? null })
  }
  const total = summarizeEvents(evidence.turns.flatMap(t => t.events))
  row.calls = total.requests
  row.tools = total.tools
  row.inTok = total.inputTokens
  row.outTok = total.outputTokens
  return evidence
}

function save(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

// 每次实验创建新目录，每题完成后替换待评审表。中途失败保留已跑记录。
export async function runBatch({ suite, repeats, version, env, ids, provider, root, source = 'simulated', ...options }) {
  if (!['real', 'simulated'].includes(source) || (source === 'real' && isTrialProvider(provider.name))) {
    throw Error('模型来源不匹配')
  }
  if (suite === 'sim') throw Error('故障集只允许模拟回放')
  const { plan, lock, rows, cases } = planFor({ suite, repeats, version, env })
  if (new Set(ids).size !== ids.length || ids.some(id => !rows.some(row => row.id === id))) {
    throw Error('筛选题号重复或超出套件')
  }
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const dir = mkdtempSync(join(root, 'run-'))
  const disabled = deviceDisabled(options.agentOptions)
  // 没有实际读回的规划结果单独保存，禁止混进 ROM 的通过率分母。
  const output = join(dir, disabled ? 'planning.json' : 'review.json')
  const review = disabled ? { plan, lock, planning: rows } : { plan, lock, rows }
  console.log('本地评审记录', output)
  save(join(dir, 'run.json'), { plan, lock, source, provider: provider.name, model: provider.model, ids,
    entry: 'runAssistant', deviceAccess: disabled ? 'disabled' : 'enabled',
    device: deviceFor(disabled, options.host) })
  save(output, review)
  let failed = 0
  for (const row of rows) {
    if (ids.length && !ids.includes(row.id)) continue
    // 建场会发键。仅剩的预算连一次调用都容不下时，下一题保持未测。
    provider.checkBudget?.()
    const task = cases.get(row.id)
    const evidence = await trial(task, row, provider, { ...options, source })
    save(join(dir, row.evidence + '.json'), evidence)
    save(output + '.tmp', review)
    renameSync(output + '.tmp', output)
    if (disabled) console.log(row.id, row.rep, row.status, '仅评测规划，未操作设备')
    else console.log(row.id, row.rep, row.status, '参考键数', task.ref.flat().length,
      '实际各轮', row.turns.map(t => t.keys?.length ?? '未知').join('/'), '待独立评审')
    if (row.status !== 'done') failed++
    const last = evidence.turns.at(-1)
    if (last.error === 'budget') return { output, failed, stopped: 'budget' }
    if (evidence.hostError || last.captureError || last.traceError ||
        (row.status === 'error' && last.error !== 'iterations')) break
  }
  return { output, failed }
}

const usage = 'pnpm --dir tools eval:agent --live [--no-device] 套件 重复次数 版本 条件 openai|claude|deepseek 模型名 [题号 ...]'
async function main(args) {
  if (!args.length || args[0] === '--help') return console.log(usage)
  const disabled = args.includes('--no-device')
  const [flag, suite, n, version, env, name, model, ...ids] = args.filter(arg => arg !== '--no-device')
  const credentials = { openai: 'OPENAI_API_KEY', claude: 'ANTHROPIC_API_KEY', deepseek: 'DEEPSEEK_API_KEY' }
  if (flag !== '--live' || !Object.hasOwn(credentials, name) || !model?.trim()) throw Error(usage)
  const apiKey = process.env[credentials[name]]
  if (!apiKey) throw Error('缺少 ' + credentials[name])
  const { createProvider } = await import('../packages/mac50g-agent/dist/src/providers/factory.js')
  const provider = createProvider(name, { apiKey, model })
  const root = fileURLToPath(new URL('runs/', import.meta.url))
  if (!disabled) execFileSync('pnpm', ['run', 'eval:prepare-host'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: 'inherit',
  })
  const batch = await runBatch({ suite, repeats: Number(n), version, env, ids, provider, root, source: 'real',
    agentOptions: { deviceAccess: disabled ? 'disabled' : 'enabled' } })
  if (batch.failed) process.exitCode = 1
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error('评测中断', error.message)
    process.exitCode = 1
  })
}
