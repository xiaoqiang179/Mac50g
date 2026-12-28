// DeepSeek Flash only. Bound charges in millionths of a yuan at peak rates with no cache hits.
// Persist a full-context reservation before each call. Crashes, timeouts and missing usage keep the reservation.
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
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
  constructor() { super(`Insufficient budget to reserve CNY ${reserve / 1_000_000} for one request. Evaluation stopped.`) }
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
    if (state.limit !== limit || !valid(state.upper)) throw Error('Invalid budget ledger or changed spending limit')
    return state
  }
  function checkBudget(state = read()) {
    if (state.upper + reserve > limit) throw new BudgetError()
  }
  async function update(change) {
    // Another process may be publishing its usage at this instant. Wait only
    // for the ledger, never resend a model request or remove another owner's lock.
    let descriptor
    for (let attempt = 0; ; attempt++) {
      try {
        descriptor = openSync(lock, 'wx', 0o600)
        break
      } catch (error) {
        if (error.code !== 'EEXIST' || attempt >= 100) throw error
        await delay(10)
      }
    }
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
  async function settle(usage) {
    const { inputTokens: input, outputTokens: output } = usage ?? {}
    if (!valid(input) || !input || input > maxInput || !valid(output) || !output || output > outputLimit) return
    await update(state => {
      state.upper += cost(input, output) - reserve
      state.input += input
      state.output += output
      state.settled++
    })
    onCharge?.(cost(input, output) - reserve)
  }
  const provider = createProvider('deepseek', {
    // Keep prior budget receipts and the frozen Chat Completions comparison reproducible.
    apiKey, model, baseURL: 'https://api.deepseek.com', legacyChat: true,
    fetch: async (url, options) => {
      const data = JSON.parse(options.body)
      // Validate the outgoing request against the SDK reservation. Never relax the limits or disable thinking.
      if (String(url) !== 'https://api.deepseek.com/chat/completions' || data.model !== model ||
          data.thinking?.type !== 'enabled' || data.max_tokens !== outputLimit) throw Error('Flash request does not match the budget assumptions')
      return send(url, { ...options, redirect: 'error' })
    },
  })
  return {
    name: provider.name, model, checkBudget,
    async complete(params) {
      await update(state => {
        // Setup checks reserve nothing. Recheck the limit and reserve under the ledger lock before sending.
        checkBudget(state)
        state.upper += reserve
        state.calls++
      })
      // Parallel trials share a ledger. Attribute each committed charge directly to its trial.
      onCharge?.(reserve)
      // Truncation or invalid arguments can still throw after the final event. Settle known usage and preserve the error.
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
        if (!params.signal?.aborted) await settle(usage)
      }
    },
  }
}

async function main([flag, name, yuan, ...ids]) {
  if (flag !== '--live' || !/^[\w-]+$/.test(name) || !ids.length) {
    throw Error('Expected --live <experiment> <budget-in-yuan> <case-id> ...')
  }
  const path = join(root, name)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim() ||
    readFileSync(new URL('../../deepseek-apikey.txt', import.meta.url), 'utf8').trim()
  if (!apiKey || /\s/.test(apiKey)) throw Error('Check the API key file format')
  const provider = meteredFlash({ apiKey, path, yuan: Number(yuan) })
  const run = await runBatch({ suite: 'mixed', repeats: 1, version: 'sequence', env: model,
    source: 'real', ids, provider, root: path })
  console.log('Conservative cost ceiling (millionths of a yuan)', readFileSync(join(path, 'budget.json'), 'utf8').trim())
  if (run.stopped === 'budget') throw new BudgetError()
  if (run.failed) process.exitCode = 1
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    if (error instanceof BudgetError) console.error(error.message)
    else console.error('Evaluation stopped', error.name, error.statusCode ?? error.code ?? 'Check configuration and experiment records')
    process.exitCode = 1
  })
}
