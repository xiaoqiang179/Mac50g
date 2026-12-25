import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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

test('Flash 仅发送至指定思考模型，按用量结算，丢失响应后即使重启也不能突破总预算', async t => {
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
  await assert.rejects(call(), /剩余预算不足/)
  assert.equal(count, 2)
})

test('空正文截断仍保留用量回调和错误，按一次总输出结算', async t => {
  const path = directory(t)
  const send = async () => response({ prompt_tokens: 400, completion_tokens: 6144, total_tokens: 6544,
    completion_tokens_details: { reasoning_tokens: 6144 } }, 'length')
  const onModelFinish = t.mock.fn()
  const provider = meteredFlash({ apiKey: 'local-only', path, yuan: 3, send })
  await assert.rejects(provider.complete({ ...request, callbacks: { onModelFinish } }), /截断/)
  assert.equal(onModelFinish.mock.callCount(), 1)
  const [truncated, usage] = onModelFinish.mock.calls[0].arguments
  assert.deepEqual([truncated, usage.reasoningTokens, usage.textTokens], [true, 6144, 0])
  assert.deepEqual(budget(path), { limit: 3_000_000, upper: 49_952, calls: 1, settled: 1, input: 400, output: 6144 })
})

test('预算缺口在建场前停止，用量缺报不退款、不再请求', async t => {
  const path = directory(t)
  const send = t.mock.fn(async () => response(undefined))
  const config = { apiKey: 'local-only', path, send }
  assert.throws(() => meteredFlash({ ...config, yuan: 2.331071 }), /2\.331072 元/)
  const provider = meteredFlash({ ...config, yuan: 2.331072 })
  await provider.complete(request)
  assert.equal(budget(path).upper, 2_331_072)
  const host = t.mock.fn()
  await assert.rejects(runBatch({ root: path, provider, host,
    suite: 'quick', repeats: 1, version: 'unit', env: 'offline', ids: ['basic-01'] }), /剩余预算不足/)
  assert.equal(host.mock.callCount(), 0)
  assert.equal(send.mock.callCount(), 1)
})

test('已收到用量的无效工具调用按终帧结算，预算仍可用于下一轮', async t => {
  const path = directory(t)
  const usage = { prompt_tokens: 20, completion_tokens: 3 }
  const send = async () => response(usage, 'tool_calls', {
    tool_calls: [{ index: 0, id: 'bad', type: 'function', function: { name: 'read_stack', arguments: '{' } }],
  })
  const provider = meteredFlash({ apiKey: 'local-only', path, yuan: 3, send })
  await assert.rejects(provider.complete(request), /无效的工具调用/)
  assert.equal(budget(path).upper, 64)
  provider.checkBudget()
})
