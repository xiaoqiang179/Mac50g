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
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { limits, planFor } from './score.mjs'
import { withHost } from './host.mjs'

function records(file) {
  return new Map(readFileSync(new URL(file, import.meta.url), 'utf8').trim().split('\n')
    .map(line => JSON.parse(line)).map(row => [row.id, row]))
}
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

// 保留动作、执行响应与 Agent 自己取得的读回，不写锁凭据、系统提示和模型内部字段。
function auditedClient(client, events) {
  return {
    listTools: signal => client.listTools(signal),
    async callTool(name, args, signal) {
      const event = { mcp: name }
      if (name === 'press_keys' || name === 'hold_key' || name === 'read_stack') {
        const { token, ...request } = args
        event.request = request
      }
      events.push(event)
      try {
        const result = await client.callTool(name, args, signal)
        if (['press_keys', 'hold_key', 'read_stack', 'read_display_text', 'read_printer'].includes(name)) {
          event.result = result
        } else if (name === 'read_display') {
          event.result = { text: result.text, pixelsBase64: result.pixelsBase64 }
        } else if (name === 'get_status') {
          const { cpuIdle, keyboardPending, stackDepth, inputLocked } = result
          event.result = { cpuIdle, keyboardPending, stackDepth, inputLocked }
        }
        event.ok = true
        return result
      } catch (error) {
        event.ok = false
        throw error
      }
    },
  }
}

export async function trial(task, row, provider, { host = withHost, lookupManual, agentOptions } = {}) {
  const [maxIterations, timeoutMs] = limits[task.budget]
  const disabled = deviceDisabled(agentOptions)
  let evidence
  const execute = async (client, readKeys) => {
    const initial = disabled ? null : await stable(client)
    if (!disabled) checkStart(task.id, initial)
    evidence = { id: task.id, rep: row.rep, initial, turns: [] }
    let offset = 0
    const history = []
    const checkpoint = createCheckpoint()
    Object.assign(row, { judge: 'pending', verified: false, corrected: false, recovery: 'na',
      calls: 0, tools: 0, status: 'done', evidence: randomUUID() })
    for (const [index, intent] of task.prompts.entries()) {
      const metrics = row.turns[index]
      const turn = { intent, events: [] }
      evidence.turns.push(turn)
      const mcp = disabled ? null : auditedClient(client, turn.events)
      metrics.rounds = 0
      row.verified = false
      const started = performance.now()
      try {
        const result = await runAssistant({
          intent, history, checkpoint, provider, lookupManual,
          openCalculator: async () => {
            if (disabled) throw Error('禁用设备时不能打开客户端')
            return mcp
          },
          options: { ...agentOptions, maxIterations, timeoutMs, vision: false, thinking: false },
          log: {
            write(type, data) {
              if (type === 'model_request') {
                row.calls++
                if (data.phase !== 'route') metrics.rounds++
                turn.events.push({ model: data.phase })
              } else if (type === 'model_response') {
                turn.events.push({ modelResult: data.phase, durationMs: data.durationMs, usage: data.response.usage })
              } else if (type === 'evidence') {
                turn.events.push({ verdict: data.status })
              } else if (type === 'tool_result' && !data.error) {
                turn.events.push({ toolResult: data.name, durationMs: data.durationMs })
              } else if (type === 'tool_start') {
                row.tools++
                turn.events.push({ tool: data.name, args: data.args })
              } else if (type === 'tool_result' && data.error) {
                turn.events.push({ toolError: data.name })
              }
            },
          },
          onEvent(event) {
            if (event.type === 'answer_reset' && !event.replacement) row.corrected = true
            if (event.type === 'cancelled') turn.stop = event.code
          },
        })
        turn.answer = result.answer
        if (disabled) turn.deviceBlocked = result.deviceBlocked === true
        turn.verified = row.verified = result.verified === true
        history.push({ role: 'user', content: intent }, { role: 'assistant', content: result.answer })
      } catch (error) {
        row.status = error.reason === 'timeout' || turn.stop === 'timeout' ? 'timeout' : 'error'
        turn.error = error.reason ?? error.name
        if (Number.isInteger(error.status)) turn.httpStatus = error.status
      } finally {
        metrics.ms = Math.ceil(performance.now() - started)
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
  if (disabled) {
    await execute()
    return evidence
  }
  try {
    await host(paths.get(task.id).setupKeys, execute)
  } catch (error) {
    if (!evidence) throw error // 建场失败，未发题
    evidence.hostError = error.name
    row.status = 'error'
    for (const metrics of row.turns) metrics.keys = null
  }
  return evidence
}

function save(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

// 每次实验创建新目录，每题完成后替换待评审表。中途失败保留已跑记录。
export async function runBatch({ suite, repeats, version, env, ids, provider, root, source = 'simulated', ...options }) {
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
    deviceAccess: disabled ? 'disabled' : 'enabled' })
  save(output, review)
  let failed = 0
  for (const row of rows) {
    if (ids.length && !ids.includes(row.id)) continue
    const task = cases.get(row.id)
    const evidence = await trial(task, row, provider, options)
    save(join(dir, row.evidence + '.json'), evidence)
    save(output + '.tmp', review)
    renameSync(output + '.tmp', output)
    if (disabled) console.log(row.id, row.rep, row.status, '仅评测规划，未操作设备')
    else console.log(row.id, row.rep, row.status, '参考键数', task.ref.flat().length,
      '实际各轮', row.turns.map(t => t.keys?.length ?? '未知').join('/'), '待独立评审')
    if (row.status !== 'done') failed++
    const last = evidence.turns.at(-1)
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
