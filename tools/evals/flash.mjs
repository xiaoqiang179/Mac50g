// DeepSeek Flash 专用。金额以百万分之一元计，按高峰、无缓存计上界。
// 每次调用前先持久化预留完整上下文的费用。崩溃、超时、用量缺失都不退回预留。
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createProvider } from '../packages/mac50g-agent/dist/src/providers/factory.js'
import { outputLimit } from '../packages/mac50g-agent/dist/src/providers/sdk.js'
import { runBatch } from './agent.mjs'

const model = 'deepseek-v4-flash'
const maxInput = 1_100_000
const cost = (input, output) => 2 * input + 8 * output
const reserve = cost(maxInput, outputLimit)
const root = fileURLToPath(new URL('runs/', import.meta.url))
const valid = n => Number.isSafeInteger(n) && n >= 0

class BudgetError extends Error {
  reason = 'budget'
  constructor() { super(`剩余预算不足以预留一次请求（${reserve / 1_000_000} 元），已停止评测`) }
}

export function meteredFlash({ apiKey, path, yuan, send = fetch, onCharge }) {
  const limit = Math.floor(yuan * 1_000_000)
  if (!valid(limit) || limit < reserve) throw new BudgetError()
  const file = join(path, 'budget.json')
  const lock = file + '.lock'
  function read() {
    let state
    try { state = JSON.parse(readFileSync(file, 'utf8')) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      state = { limit, upper: 0, calls: 0, settled: 0, input: 0, output: 0 }
    }
    if (state.limit !== limit || !valid(state.upper)) throw Error('预算账本无效或额度已变化')
    return state
  }
  function checkBudget(state = read()) {
    if (state.upper + reserve > limit) throw new BudgetError()
  }
  function update(change) {
    const descriptor = openSync(lock, 'wx', 0o600)
    try {
      const state = read()
      change(state)
      writeFileSync(file + '.tmp', JSON.stringify(state) + '\n', { mode: 0o600 })
      renameSync(file + '.tmp', file)
    } finally {
      closeSync(descriptor)
      unlinkSync(lock)
    }
  }
  function settle(usage) {
    const { inputTokens: input, outputTokens: output } = usage ?? {}
    if (!valid(input) || !input || input > maxInput || !valid(output) || !output || output > outputLimit) return
    update(state => {
      state.upper += cost(input, output) - reserve
      state.input += input
      state.output += output
      state.settled++
    })
    onCharge?.(cost(input, output) - reserve)
  }
  const provider = createProvider('deepseek', {
    apiKey, model, baseURL: 'https://api.deepseek.com',
    fetch: async (url, options) => {
      const data = JSON.parse(options.body)
      // 按 SDK 配额预留后还需核对实际请求，不能自行放宽或降级为非思考。
      if (String(url) !== 'https://api.deepseek.com/chat/completions' || data.model !== model ||
          data.thinking?.type !== 'enabled' || data.max_tokens !== outputLimit) throw Error('Flash 请求与预算条件不符')
      return send(url, { ...options, redirect: 'error' })
    },
  })
  return {
    name: provider.name, model, checkBudget,
    async complete(params) {
      update(state => {
        // 建场预检不占额度。每次出站前仍须在账本锁内重新校验并预留。
        checkBudget(state)
        state.upper += reserve
        state.calls++
      })
      // 并行题次共用一本账，按本次已落盘的金额单独归属，不能用全局余额差混算。
      onCharge?.(reserve)
      // 终帧之后仍可能因截断或参数无效抛错。用量已确认时仍应结算并保留原错误。
      let usage
      try {
        const result = await provider.complete({ ...params, callbacks: {
          ...params.callbacks,
          onModelFinish(truncated, reported) {
            usage = reported
            params.callbacks?.onModelFinish?.(truncated, reported)
          },
        } })
        usage ??= result.usage
        return result
      } finally {
        if (!params.signal?.aborted) settle(usage)
      }
    },
  }
}

async function main([flag, name, yuan, variants, ...ids]) {
  if (flag !== '--live' || !/^[\w-]+$/.test(name) || !ids.length) {
    throw Error('参数为 --live 实验名 预算元 配置列表 题号 …')
  }
  const path = join(root, name)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim() ||
    readFileSync(new URL('../../deepseek-apikey.txt', import.meta.url), 'utf8').trim()
  if (!apiKey || /\s/.test(apiKey)) throw Error('请检查密钥文件格式')
  const provider = meteredFlash({ apiKey, path, yuan: Number(yuan) })
  for (const variant of variants.split(',')) {
    if (!['react', 'no-rag', 'no-layout', 'no-semantic', 'no-compression', 'no-plan', 'full'].includes(variant)) {
      throw Error('未知评测配置')
    }
    const run = await runBatch({ suite: 'mixed', repeats: 1, version: variant, env: model,
      source: 'real', ids, provider, root: path, agentOptions: { variant } })
    console.log('保守计费上界（百万分之一元）', readFileSync(join(path, 'budget.json'), 'utf8').trim())
    if (run.stopped === 'budget') throw new BudgetError()
    if (run.failed) process.exitCode = 1
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    if (error instanceof BudgetError) console.error(error.message)
    else console.error('评测已停止', error.name, error.statusCode ?? error.code ?? '请检查配置与实验记录')
    process.exitCode = 1
  })
}
