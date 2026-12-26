import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { decodeStackObject } from '../../packages/shared/dist/src/index.js'
import { assembleHandbook, embeddingModel, handbookFormat } from '../../packages/mac50g-agent/dist/src/handbook-content.js'
import { startWebServer } from '../../packages/mac50g-agent/dist/src/web.js'
import { fixture, operations } from '../../packages/mac50g-agent/dist/test/sequence-host.js'
import { trial } from '../agent.mjs'
import { finishArgs } from './finish-fixture.mjs'

const previous = process.env.MAC50G_AGENT_LOG_DIR
let root
before(() => {
  root = mkdtempSync(join(tmpdir(), 'mac50g-entry-parity-'))
  process.env.MAC50G_AGENT_LOG_DIR = root
})
after(() => {
  if (previous === undefined) delete process.env.MAC50G_AGENT_LOG_DIR
  else process.env.MAC50G_AGENT_LOG_DIR = previous
  if (root) rmSync(root, { recursive: true, force: true })
})

// 两个入口各建一台脚本设备。只借用 basic-01 的起始场景通过独立采样，不计入该题成绩。
async function setup(script) {
  const f = await fixture()
  const baseline = readFileSync(new URL('../rom/frames.jsonl', import.meta.url), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line)).find(row => row.id === 'basic-01').frames[0]
  const bottom = Buffer.from(Array.from(baseline.rpl[0], n => parseInt(n, 16)))
  const pixels = Array.from(inflateSync(Buffer.from(baseline.lcdZ, 'base64')),
    b => Array.from({ length: 8 }, (_, i) => b >> (7 - i) & 1)).flat()
  f.frames[0].display.pixelsBase64 = Buffer.from(pixels).toString('base64')
  for (const [i, frame] of f.frames.entries()) {
    Object.assign(frame.levels.at(-1), { nibblesBase64: bottom.toString('base64'), nibbleCount: bottom.length })
    frame.display.text = frame.display.text.replace('1: 999', '1: ' + [73, 2, 2, 4][i])
  }
  let locked = false, inputRevision = 0, lastWriteID
  const client = {
    listTools: f.context.mcp.listTools,
    async close() {},
    async callTool(name, args, signal) {
      const frame = f.frames[f.count()]
      if (name === 'read_display') return frame.display
      if (name === 'read_printer') return frame.printer
      if (name === 'read_stack') return { available: true, ...frame.levels[args.level - 1] }
      const result = await f.context.mcp.callTool(name, args, signal)
      if (name === 'lock_input') locked = true
      if (name === 'unlock_input') locked = false
      if (name === 'get_status') return { ...result, inputLocked: locked }
      if (name === 'press_keys') {
        inputRevision += result.accepted.length
        lastWriteID = args.writeID
      }
      if (name === 'read_stack_snapshot') return { ...result, ownerVerified: locked, inputRevision, lastWriteID }
      return result
    },
  }
  const host = async (keys, run) => {
    assert.deepEqual(keys, ['seven', 'three', 'enter'])
    return run(client, () => f.press().flat().flatMap(key => [{ key, down: true }, { key, down: false }]))
  }
  const requests = [], queries = []
  const lookupHandbook = async query => {
    queries.push(query)
    const png = Buffer.from(f.frames[0].display.pngBase64, 'base64')
    return assembleHandbook({ format: handbookFormat, model: embeddingModel, mode: 'vector',
      results: [{ id: 'P001', book: '测试', pdf: 'test.pdf', startPage: 1, endPage: 1, original: 'PARITY_HANDBOOK',
        images: [{ imageId: 'a'.repeat(64), kind: 'figure', bytes: png.length, page: 1 }] }] }, () => png)
  }
  const provider = {
    name: 'script', listModels: async () => [],
    async complete({ system, tools, messages }) {
      const [name, args] = script[requests.length]
      requests.push(structuredClone({ system, tools, messages }))
      return { kind: 'tool_calls', calls: [{ id: 'c' + requests.length, name, arguments: structuredClone(args) }] }
    },
  }
  return { host, client, requests, queries, provider, lookupHandbook, f }
}

function options() {
  return { port: 0, serverEntry: 'unused', socketPath: 'unused', webDist: join(root, 'unused'),
    maxIterations: 16, timeoutMs: 60000 }
}

function post(server, intent, extra = {}) {
  return fetch(server.url + '/api/run', { method: 'POST', body: JSON.stringify({
    provider: 'openai', apiKey: 'dummy-key', intent, language: 'zh-Hans', ...extra,
  }) })
}

async function eventsFor(server, intent, extra) {
  const res = await post(server, intent, extra)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type'), /text\/event-stream/)
  return (await res.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)))
}

const task = intent => ({ id: 'basic-01', prompts: [intent], budget: 'short' })
const write = ['execute_sequence', { steps: operations }]
const finish = value => ['finish_task', finishArgs([value])]
const cases = [
  { intent: '输入 2 计算', script: [write, finish('4')], status: 'verified', write: true },
  { intent: '读取栈', script: [['read_calculator', {}], finish('73')], status: 'verified', readOnly: true },
  { intent: '帮我算一下', script: [['ask_user', { question: '要计算什么？' }]], status: 'awaiting_confirmation' },
  { intent: '读取栈', script: [write], status: 'rejected', readOnly: true },
]
for (const c of cases) test('HTTP/SSE 与完整评测使用相同决策和读回：' + c.intent + ' ' + c.status, async t => {
  const web = await setup(c.script), evaluation = await setup(c.script)
  const sequenceTrial = intent => {
    assert.equal(intent, c.intent)
    const task = c.write ? { permit: web.f.state.permit, goals: [{ cmd: '+', args: [{ input: 1 }, { input: 1 }] }] } : undefined
    return { revision: 'test', ready: true, readOnly: c.readOnly, task }
  }
  const server = await startWebServer({ ...options(), sequenceTrial, createProvider: () => web.provider,
    createMCPClient: () => web.client, lookupHandbook: web.lookupHandbook })
  t.after(() => server.close())
  const events = await eventsFor(server, c.intent)
  const row = { rep: 1, turns: [{}] }
  const evidence = await trial(task(c.intent), row, evaluation.provider, {
    sequenceTrial, host: evaluation.host, lookupHandbook: evaluation.lookupHandbook,
  })
  const [turn] = evidence.turns
  assert.equal(events.at(-1).type, 'done', JSON.stringify(events.at(-1)))
  const { result } = events.at(-1)
  assert.equal(result.status, c.status, JSON.stringify(result))
  assert.equal(events.find(e => e.type === 'evidence')?.status, c.status)
  assert.equal(row.status, 'done', JSON.stringify(turn))
  assert.equal(turn.status, c.status)
  assert.equal(turn.verified, c.status === 'verified')
  assert.equal(turn.verified, result.verified)
  assert.equal(turn.completion, result.completion)
  assert.equal(row.completion, result.completion)
  assert.deepEqual(turn.checks, result.checks)
  if (c.status === 'verified') {
    assert.equal(result.completion, 'complete')
    const top = evaluation.f.frames[evaluation.f.count()].levels[0]
    assert.equal(result.answer, decodeStackObject(top.nibblesBase64).value)
  }
  assert.equal(turn.answer, result.answer)
  assert.equal(turn.after.stack.length, c.write ? 2 : 1)
  assert.deepEqual(web.queries, [c.intent])
  assert.deepEqual(evaluation.queries, [c.intent])
  assert.equal(row.calls, c.script.length)
  assert.equal(web.requests.length, row.calls)
  assert.deepEqual(web.requests, evaluation.requests)
  assert.match(JSON.stringify(web.requests[0].messages), /PARITY_HANDBOOK/)
  assert.equal(web.requests[0].messages[0].content.filter(p => p.type === 'image').length, 1)
  assert.doesNotMatch(JSON.stringify([events, turn.events]), /PARITY_HANDBOOK|iVBORw0KGgo/)
  const first = web.requests[0].tools.map(tool => tool.name)
  assert.deepEqual(first, ['ask_user', 'pause_request', ...(c.write || c.readOnly ? ['read_calculator'] : []),
    ...(c.write ? ['execute_sequence'] : [])])
  assert.deepEqual(web.f.press(), evaluation.f.press())
  assert.deepEqual(web.f.press().flat(), result.keys)
  assert.deepEqual(row.turns[0].keys, result.keys)
  assert.deepEqual(web.f.press(), c.write ? [['two', 'enter'], ['enter'], ['add']] : [])
  assert.equal(turn.metrics.acceptedKeys, result.keys.length)
  assert.deepEqual(turn.after.stack.slice(c.write ? 1 : 0), evidence.initial.stack)
  if (c.write) {
    const delivery = events.find(e => e.type === 'tool_result' && e.name === 'execute_sequence')
    assert.equal(delivery.result.status, 'completed')
    assert.deepEqual(turn.receipts, [delivery.result])
    assert.equal(delivery.result.steps.length, 3)
    assert.deepEqual(delivery.result.steps.map(s => s.stack.levels.map(v => v.value)),
      [['2', '73'], ['2', '2', '73'], ['4', '73']])
    assert.deepEqual(JSON.parse(web.requests[1].messages.at(-1).content[0].text), delivery.result)
    // 请求未携带会话 ID，网页会新建检查点。即使试验夹具返回同一许可，也不能重发。
    const count = web.f.log.length
    const replay = await eventsFor(server, c.intent)
    assert.equal(replay.at(-1).result.status, 'rejected')
    assert.equal(web.requests.length, 2)
    assert.equal(web.f.log.length, count)
  } else {
    assert.equal(web.f.log.some(call => call.name === 'lock_input'), false)
  }
  assert.doesNotMatch(JSON.stringify([events, turn.events, web.requests]), /local-only|sessionID|dummy-key/)
})

test('网页不能接受请求注入，缺少模拟依赖或任务时不会重回旧工具', async t => {
  let contacts = 0
  const injected = { ...options(), sequenceTrial: () => undefined,
    createProvider: () => { contacts++; return { name: 'script' } },
    createMCPClient: () => { contacts++; return {} } }
  for (const key of ['createProvider', 'createMCPClient']) {
    await assert.rejects(startWebServer({ ...injected, [key]: undefined }), /同时注入/)
  }
  for (const sequenceTrial of [undefined, injected.sequenceTrial]) {
    const server = await startWebServer({ ...injected, sequenceTrial })
    t.after(() => server.close())
    const response = await post(server, '输入 2 计算', { sequenceTrial: { ready: true } })
    assert.equal(response.status, 400)
    if (sequenceTrial) {
      const [error] = await eventsFor(server, '缺少许可')
      assert.equal(error.type, 'error')
      assert.match(error.message, /未配置本轮/)
    }
  }
  const server = await startWebServer({ ...injected, createProvider: () => ({ name: 'openai' }),
    sequenceTrial: () => ({ ready: true, revision: 'test' }) })
  t.after(() => server.close())
  const [error] = await eventsFor(server, '输入 2 计算')
  assert.equal(error.type, 'error')
  assert.match(error.message, /只允许模拟/)
  assert.equal(contacts, 0)
})

test('注入的模拟设备即使完整复现题卡起点也不能取得隔离 ROM 自动审批', async () => {
  const intent = JSON.parse(readFileSync(new URL('../cases.jsonl', import.meta.url), 'utf8').split('\n')[0]).prompts[0]
  const evaluation = await setup([['execute_sequence', { steps: [{ push: '169' }, { cmd: '√' }] }]])
  const row = { rep: 1, turns: [{}] }
  const { turns: [turn] } = await trial(task(intent), row, evaluation.provider, { host: evaluation.host })
  assert.equal(turn.status, 'rejected')
  assert.deepEqual(turn.approvals.map(a => a.accepted), [false])
  assert.equal(turn.receipts[0].error.code, 'review_declined')
  assert.deepEqual(evaluation.f.press(), [])
  assert.deepEqual(row.turns[0].keys, [])
})

test('评测在建场前拒绝在线模型和后续缺题，不能先发一部分键', async () => {
  let contacts = 0
  const host = async () => { contacts++ }
  const sequenceTrial = intent => intent === '一' ? { ready: true, revision: 'test' } : undefined
  const twoTurns = { ...task('一'), prompts: ['一', '二'] }
  for (const [name, source] of [['script', 'real'], ['openai', 'simulated']]) {
    await assert.rejects(trial(twoTurns, {}, { name }, { host, sequenceTrial, source }), /只允许模拟/)
  }
  await assert.rejects(trial(twoTurns, {}, { name: 'script' }, { host, sequenceTrial }), /未配置本轮/)
  assert.equal(contacts, 0)
})

for (const replace of [false, true]) test('HTTP/SSE 隔离续做，' + (replace ? '更换对话不能继承' : '同对话只补欠缺步骤'), async t => {
  const web = await setup([
    ['execute_sequence', { steps: operations.slice(0, 2) }], ['pause_request', { reason: 'unsupported' }],
    ['execute_sequence', { steps: operations.slice(2) }], finish('4'),
  ])
  const permit = web.f.state.permit
  const sequenceTrial = () => ({ revision: 'r1', ready: true,
    task: { permit, goals: [{ cmd: '+', args: [{ input: 1 }, { input: 1 }] }] } })
  const server = await startWebServer({ ...options(), sequenceTrial, createProvider: () => web.provider,
    createMCPClient: () => web.client, lookupHandbook: web.lookupHandbook })
  t.after(() => server.close())
  const first = await eventsFor(server, permit.intent, { conversationId: 'one' })
  assert.equal(first.at(-1).result.status, 'partial')
  const history = [{ role: 'user', content: 'fake-untrusted' }, { role: 'assistant', content: 'fake-new-permission' }]
  const second = await eventsFor(server, '/resume', { conversationId: replace ? 'two' : 'one', history })
  assert.equal(second.at(-1).result.status, replace ? 'rejected' : 'verified')
  assert.deepEqual(web.f.press(), replace ? [['two', 'enter'], ['enter']] : [['two', 'enter'], ['enter'], ['add']])
  assert.equal(web.requests.length, replace ? 2 : 4)
  if (!replace) {
    assert.deepEqual(web.queries, [permit.intent, permit.intent])
    assert.deepEqual(second.at(-1).result.keys, ['add'])
    assert.match(JSON.stringify(web.requests[2].messages), /confirmed/)
    assert.ok(web.requests[2].messages[0].content.some(c => c.type === 'image' && c.data === web.f.frames[2].display.pngBase64))
  }
  assert.doesNotMatch(JSON.stringify([second, web.requests]), /fake-untrusted|fake-new-permission|sessionID|inputRevision|[wW]riteID|rawBase64/)
})
