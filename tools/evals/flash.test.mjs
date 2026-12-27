import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { meteredFlash } from './flash.mjs'
import { runBatch } from './agent.mjs'

const request = { system: 'test', tools: [], messages: [{ role: 'user', content: 'test' }] }
const budget = path => JSON.parse(readFileSync(join(path, 'budget.json')))
function directory(t) {
  const path = mkdtempSync(join(tmpdir(), 'mac50g-budget-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
function response(usage, reason = 'stop', delta = reason === 'stop' ? { content: 'ok' } : { reasoning_content: 'private' }) {
  const blocks = [
    { choices: [{ index: 0, delta, finish_reason: reason }] },
    { choices: [], usage },
  ]
  return new Response(blocks.map(x => 'data: ' + JSON.stringify(x) + '\n\n').join('') + 'data: [DONE]\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } })
}

test('use only the configured Flash thinking model, settle actual usage and respect the cap after response loss and restart', async t => {
  const path = directory(t)
  let count = 0
  const send = async (url, init) => {
    count++
    const data = JSON.parse(init.body)
    assert.equal(String(url), 'https://api.deepseek.com/chat/completions')
    assert.equal(data.model, 'deepseek-v4-flash')
    assert.equal(data.thinking.type, 'enabled')
    assert.equal(data.max_tokens, 16384)
    assert.equal(init.redirect, 'error')
    if (count > 1) throw Error('offline')
    return response({ prompt_tokens: 20, completion_tokens: 3, total_tokens: 23 })
  }
  const call = () => meteredFlash({ apiKey: 'local-only', path, yuan: 3, send })
    .complete({ ...request, thinking: false })
  assert.equal((await call()).text, 'ok')
  assert.equal(budget(path).upper, 64)
  await assert.rejects(call())
  assert.equal(budget(path).upper, 64 + 2_331_072)
  await assert.rejects(call(), /Insufficient budget/)
  assert.equal(count, 2)
})

test('wait for competing reservations and settlements without repeating the request', async t => {
  const path = directory(t)
  const lock = join(path, 'budget.json.lock')
  function compete() {
    writeFileSync(lock, '', { flag: 'wx', mode: 0o600 })
    setTimeout(() => unlinkSync(lock), 35)
  }
  const send = t.mock.fn(async () => {
    compete()
    return response({ prompt_tokens: 20, completion_tokens: 3 })
  })
  compete()
  await meteredFlash({ apiKey: 'local-only', path, yuan: 3, send }).complete(request)
  assert.equal(send.mock.callCount(), 1)
  assert.deepEqual(budget(path), { limit: 3_000_000, upper: 64, calls: 1, settled: 1, input: 20, output: 3 })
})

test('retain the usage callback and truncation error for an empty answer and charge total output once', async t => {
  const path = directory(t)
  const send = async () => response({ prompt_tokens: 400, completion_tokens: 6144, total_tokens: 6544,
    completion_tokens_details: { reasoning_tokens: 6144 } }, 'length')
  const onModelFinish = t.mock.fn()
  const provider = meteredFlash({ apiKey: 'local-only', path, yuan: 3, send })
  await assert.rejects(provider.complete({ ...request, callbacks: { onModelFinish } }), { code: 'model_truncated', message: /output limit/ })
  assert.equal(onModelFinish.mock.callCount(), 1)
  const [truncated, usage] = onModelFinish.mock.calls[0].arguments
  assert.deepEqual([truncated, usage.reasoningTokens, usage.textTokens], [true, 6144, 0])
  assert.deepEqual(budget(path), { limit: 3_000_000, upper: 49_952, calls: 1, settled: 1, input: 400, output: 6144 })
})

test('stop before setup on a budget shortfall and keep the reservation without retrying when usage is missing', async t => {
  const path = directory(t)
  const send = t.mock.fn(async () => response(undefined))
  const config = { apiKey: 'local-only', path, send }
  assert.throws(() => meteredFlash({ ...config, yuan: 2.331071 }), /CNY 2\.331072/)
  const provider = meteredFlash({ ...config, yuan: 2.331072 })
  await provider.complete(request)
  assert.equal(budget(path).upper, 2_331_072)
  const host = t.mock.fn()
  await assert.rejects(runBatch({ root: path, provider, host,
    suite: 'quick', repeats: 1, version: 'unit', env: 'offline', ids: ['basic-01'] }), /Insufficient budget/)
  assert.equal(host.mock.callCount(), 0)
  assert.equal(send.mock.callCount(), 1)
})

test('settle an invalid tool call from final usage and leave the remaining budget available for the next turn', async t => {
  const path = directory(t)
  const usage = { prompt_tokens: 20, completion_tokens: 3 }
  const send = async () => response(usage, 'tool_calls', {
    tool_calls: [{ index: 0, id: 'bad', type: 'function', function: { name: 'read_stack', arguments: '{' } }],
  })
  const provider = meteredFlash({ apiKey: 'local-only', path, yuan: 3, send })
  await assert.rejects(provider.complete(request), { code: 'model_request_failed', message: /invalid tool call/ })
  assert.equal(budget(path).upper, 64)
  provider.checkBudget()
})
