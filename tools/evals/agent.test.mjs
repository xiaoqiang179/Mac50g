// 环境、分母和证据检查在没有 ROM、密钥和 SwiftPM 调试产物的机器上也应生效。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { runBatch } from './agent.mjs'
import { load } from './score.mjs'
import { renderReport } from './report.mjs'

const defaults = { suite: 'quick', version: 'unit', repeats: 1, env: 'offline', ids: ['basic-01'] }
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mac50g-agent-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const [first] = readFileSync(new URL('rom/frames.jsonl', import.meta.url), 'utf8').split('\n')
  const { rpl, lcdZ } = JSON.parse(first).frames[0]
  const pixels = Array.from(inflateSync(Buffer.from(lcdZ, 'base64')),
    b => Array.from({length: 8}, (_, i) => b >> (7-i) & 1)).flat()
  const calls = {
    get_status: { cpuIdle: true, shutdown: false, keyboardPending: false, inputLocked: false,
      stackDepthValid: true, stackDepth: 1 },
    read_display: { pixelsBase64: Buffer.from(pixels).toString('base64') },
    read_stack: { available: true, nibblesBase64: Buffer.from(Array.from(rpl[0], n => parseInt(n, 16))).toString('base64') },
    read_printer: { available: true, bytes: 0 },
  }
  const host = async (setupKeys, run) => {
    assert.deepEqual(setupKeys, ['seven', 'three', 'enter'])
    return run({ callTool: async name => calls[name] }, () => [])
  }
  return { options: { ...defaults, host, root, provider: { name: 'mock' } }, calls }
}

test('拒绝用真实宿主做故障注入或越过计划选题', async t => {
  const { options } = fixture(t)
  for (const update of [{ suite: 'sim' }, { ids: ['basic-09'] }, { ids: ['basic-01', 'basic-01'] }]) {
    await assert.rejects(runBatch({ ...options, ...update }), /故障集|筛选题号/)
  }
})

test('初始状态不符时不向模型发题', async t => {
  const { options, calls } = fixture(t)
  calls.read_stack.nibblesBase64 = 'AQ=='
  await assert.rejects(runBatch(options), /初始栈/)
})

test('路由失败保留试验且不写入密钥和供应商错误正文', async t => {
  const { options } = fixture(t)
  options.provider.complete = async () => { throw Object.assign(Error('secret-marker'), { status: 401 }) }
  const { output, failed } = await runBatch(options)
  assert.equal(failed, 1)
  const text = readFileSync(output, 'utf8')
  const [first, ...rest] = JSON.parse(text).rows
  assert.equal(first.status, 'error')
  assert.equal(first.calls, 1)
  assert.equal(first.turns[0].rounds, 0)
  assert.ok(rest.every(row => row.status === 'unrun'))
  const evidence = readFileSync(join(dirname(output), first.evidence + '.json'), 'utf8')
  assert.equal(JSON.parse(evidence).turns[0].httpStatus, 401)
  assert.doesNotMatch(text + evidence, /secret-marker/)
  assert.throws(() => load(output), /独立评审/)
})

test('轮次上限和超时保留失败记录，随后题次仍执行', async t => {
  const { options } = fixture(t)
  const stops = ['iterations', 'timeout']
  options.provider.complete = async () => { throw Object.assign(Error(), { reason: stops.shift() }) }
  const { output, failed } = await runBatch({ ...options, repeats: 2 })
  const rows = JSON.parse(readFileSync(output, 'utf8')).rows
  assert.equal(failed, 2)
  assert.deepEqual(rows.slice(0, 2).map(row => row.status), ['error', 'timeout'])
})

test('题内预算不足保留当前证据，停止后续题次并标明原因', async t => {
  const { options } = fixture(t)
  options.provider.complete = async () => { throw Object.assign(Error(), { reason: 'budget' }) }
  const { output, failed, stopped } = await runBatch({ ...options, repeats: 2 })
  const [first, ...rest] = JSON.parse(readFileSync(output, 'utf8')).rows
  assert.deepEqual([failed, stopped, first.status], [1, 'budget', 'error'])
  assert.equal(first.calls, 0)
  assert.ok(rest.every(row => row.status === 'unrun'))
  assert.match(renderReport(output), /剩余预算不足/)
})

test('终帧无效或宿主退出异常仍留存已跑试验及局部轨迹', async t => {
  for (const invalidFrame of [true, false]) {
    const { options, calls } = fixture(t)
    const edges = [{ key: 'one', down: true }]
    const host = async (setup, run) => {
      await options.host(setup, client => run(client, () => edges))
      if (!invalidFrame) throw Error('模拟宿主退出错误')
    }
    options.provider.complete = async () => {
      if (invalidFrame) calls.read_display = {}
      throw Error('模拟中断')
    }
    const { output } = await runBatch({ ...options, host })
    const [row] = JSON.parse(readFileSync(output, 'utf8')).rows
    const evidence = JSON.parse(readFileSync(join(dirname(output), row.evidence + '.json'), 'utf8'))
    assert.equal(row.status, 'error')
    assert.equal(row.turns[0].keys, null)
    assert.deepEqual(evidence.turns[0].edges, edges)
    assert.ok(invalidFrame ? evidence.turns[0].captureError : evidence.hostError)
  }
})

test('完整入口区分已截断的模型响应、失败请求和设备证据，保留用量', async t => {
  const { options } = fixture(t)
  options.provider.complete = async ({ callbacks }) => {
    callbacks.onTransportRetry()
    callbacks.onModelFinish(true, { inputTokens: 400, outputTokens: 6144, reasoningTokens: 6144, textTokens: 0 })
    throw Error('截断')
  }
  await assert.rejects(runBatch({ ...options, source: 'real' }), /来源/)
  const { output } = await runBatch(options)
  const [row] = JSON.parse(readFileSync(output, 'utf8')).rows
  const proof = JSON.parse(readFileSync(join(dirname(output), row.evidence + '.json'), 'utf8'))
  assert.deepEqual([proof.entry, proof.source, proof.device], ['runAssistant', 'simulated', 'mock'])
  assert.deepEqual([row.status, row.calls, row.inTok, row.outTok], ['error', 1, 400, 6144])
  const m = proof.turns[0].metrics
  assert.deepEqual([m.responses, m.transportRetries, m.truncated, m.reasoningTokens], [1, 1, 1, 6144])
  assert.equal(m.phases.route.requests, 1)
  assert.deepEqual([m.phases.route.truncated, m.phases.route.reasoningTokens, m.phases.route.textTokens], [1, 6144, 0])
  assert.equal(m.cachedInputTokens, null)
  assert.equal(m.mcpCalls, 0)
  assert.equal(m.keys, 0)
  const html = renderReport(output)
  for (const label of ['完整入口 runAssistant', '模拟模型 · 模拟设备', '截断 1', '传输重试 1',
    '理解请求 1/1', '推理 6144，正文 0', '总体成功率 未计分']) assert.ok(html.includes(label), label)
})
