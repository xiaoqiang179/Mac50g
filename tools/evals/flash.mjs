// DeepSeek Flash 专用。金额以百万分之一元计，按高峰、无缓存计上界。
// 每次调用前先持久化预留完整上下文的费用。崩溃、超时、用量缺失都不退回预留。
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createProvider } from '../packages/mac50g-agent/dist/src/providers/factory.js'
import { runBatch } from './agent.mjs'

const model = 'deepseek-flash'
const maxOutput = 2048
const reserve = 2 * 1_100_000 + 8 * maxOutput
const root = fileURLToPath(new URL('runs/', import.meta.url))
const valid = n => Number.isSafeInteger(n) && n >= 0

export function meteredFlash({ apiKey, path, yuan, send = fetch }) {
  const limit = Math.floor(yuan * 1_000_000)
  if (!valid(limit) || limit < reserve) throw Error('预算不足以预留一次请求')
  const file = join(path, 'budget.json')
  const lock = file + '.lock'
  function update(change) {
    const descriptor = openSync(lock, 'wx', 0o600)
    try {
      let state
      try { state = JSON.parse(readFileSync(file, 'utf8')) }
      catch (error) {
        if (error.code !== 'ENOENT') throw error
        state = { limit, upper: 0, calls: 0, settled: 0, input: 0, output: 0 }
      }
      if (state.limit !== limit || !valid(state.upper)) throw Error('预算账本无效或额度已变化')
      change(state)
      writeFileSync(file + '.tmp', JSON.stringify(state) + '\n', { mode: 0o600 })
      renameSync(file + '.tmp', file)
      return state
    } finally {
      closeSync(descriptor)
      unlinkSync(lock)
    }
  }
  const provider = createProvider('deepseek', {
    apiKey, model, baseURL: 'https://api.deepseek.com',
    fetch: async (url, options) => {
      const data = JSON.parse(options.body)
      if (String(url) !== 'https://api.deepseek.com/chat/completions' || data.model !== model ||
          data.thinking?.type !== 'disabled') throw Error('拒绝向其他地址或模型发送请求')
      data.max_tokens = maxOutput
      return send(url, { ...options, redirect: 'error', body: JSON.stringify(data) })
    },
  })
  return {
    name: provider.name, model,
    async complete(params) {
      update(state => {
        if (state.upper + reserve > limit) throw Error('预算已达上限')
        state.upper += reserve
        state.calls++
      })
      const result = await provider.complete({ ...params, thinking: false })
      const { inputTokens: input, outputTokens: output } = result.usage ?? {}
      if (valid(input) && input > 0 && valid(output) && output > 0 && output <= maxOutput && input <= 1_100_000) {
        update(state => {
          state.upper += 2 * input + 8 * output - reserve
          state.input += input
          state.output += output
          state.settled++
        })
      }
      return result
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
    if (run.failed) process.exitCode = 1
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error('评测已停止', error.name, error.statusCode ?? error.code ?? '请检查配置与实验记录')
    process.exitCode = 1
  })
}
