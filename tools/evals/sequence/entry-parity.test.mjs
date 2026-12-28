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

// Give each entry point a scripted device. Use basic-01 setup for independent sampling only and exclude it from scoring.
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
      const step = script[requests.length]
      requests.push(structuredClone({ system, tools, messages }))
      if (typeof step === 'string') return { kind: 'final', text: step }
      const [name, args] = step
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
const search = ['search_manual', { query: 'RPN stack' }]
const cases = [
  { intent: '输入 2 计算', script: [write, '4'], status: 'verified', write: true },
  { intent: '读取栈', script: [search, ['read_calculator', {}], '73'], status: 'readback', readOnly: true, search: true },
  { intent: '帮我算一下', script: [['ask_user', { question: '要计算什么？' }]], status: 'awaiting_confirmation' },
  { intent: '读取栈', script: [write], status: 'rejected', readOnly: true },
]
for (const [index, c] of cases.entries()) test(`HTTP/SSE and full evaluation agree on decisions and readback for case ${index + 1} (${c.status})`, async t => {
  const web = await setup(c.script), evaluation = await setup(c.script)
  const sequenceTrial = intent => {
    assert.equal(intent, c.intent)
    const task = c.write ? { permit: web.f.state.permit, goals: [{ cmd: '+', args: [{ input: 1 }, { input: 1 }] }] } : undefined
    return { revision: 'test', ready: true, readOnly: c.readOnly, task }
  }
  const server = await startWebServer({ ...options(), sequenceTrial, createProvider: () => web.provider,
    createMCPClient: () => web.client, lookupHandbook: web.lookupHandbook })
  t.after(() => server.close())
  // Both simulated transports must opt into the same image policy for this comparison.
  const events = await eventsFor(server, c.intent, { vision: true })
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
  assert.equal(turn.answerDelivered, result.answerDelivered === true)
  assert.equal(row.answerDelivered, turn.answerDelivered)
  assert.equal(row.answerDelivered, !!c.write || c.status === 'readback')
  if (row.answerDelivered) {
    const top = evaluation.f.frames[evaluation.f.count()].levels[0]
    assert.equal(result.answer, decodeStackObject(top.nibblesBase64).value)
  }
  assert.equal(turn.answer, result.answer)
  assert.equal(turn.after.stack.length, c.write ? 2 : 1)
  assert.deepEqual(web.queries, c.search ? [search[1].query] : [])
  assert.deepEqual(evaluation.queries, web.queries)
  assert.equal(row.calls, c.script.length)
  assert.equal(web.requests.length, row.calls)
  assert.deepEqual(web.requests, evaluation.requests)
  assert.equal(web.requests[0].messages[0].content, c.intent)
  assert.doesNotMatch(JSON.stringify(web.requests[0]), /PARITY_HANDBOOK|iVBORw0KGgo/)
  if (c.search) {
    const entry = web.requests[1].messages.at(-1)
    assert.equal(entry.name, 'search_manual')
    assert.equal(entry.toolCallId, 'c1')
    assert.match(JSON.stringify(entry.content), /PARITY_HANDBOOK/)
    assert.equal(entry.content.filter(p => p.type === 'image').length, 1)
    assert.ok(web.requests[1].tools.some(t => t.name === 'read_calculator'))
    assert.equal(turn.events.find(e => e.handbook)?.handbook.blocks[0].id, 'P001')
  }
  assert.doesNotMatch(JSON.stringify([events, turn.events]), /PARITY_HANDBOOK|iVBORw0KGgo/)
  const first = web.requests[0].tools.map(tool => tool.name)
  assert.deepEqual(first.sort(), ['ask_user', 'pause_request', 'search_manual',
    ...(c.write || c.readOnly ? ['read_calculator'] : []), ...(c.write ? ['execute_sequence'] : [])].sort())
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
    // Without a session ID the web route creates a checkpoint. Even an identical fixture grant cannot permit a resend.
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

test('the web route rejects request injection and never falls back to legacy tools for missing dependencies or tasks', async t => {
  let contacts = 0
  const injected = { ...options(), sequenceTrial: () => undefined,
    createProvider: () => { contacts++; return { name: 'script' } },
    createMCPClient: () => { contacts++; return {} } }
  for (const key of ['createProvider', 'createMCPClient']) {
    await assert.rejects(startWebServer({ ...injected, [key]: undefined }), /Inject both a simulated model and an isolated calculator/)
  }
  for (const sequenceTrial of [undefined, injected.sequenceTrial]) {
    const server = await startWebServer({ ...injected, sequenceTrial })
    t.after(() => server.close())
    const response = await post(server, '输入 2 计算', { sequenceTrial: { ready: true } })
    assert.equal(response.status, 400)
    if (sequenceTrial) {
      const [error] = await eventsFor(server, '缺少许可')
      assert.equal(error.type, 'error')
      assert.match(error.message, /No sequence trial configured for this turn/)
    }
  }
  const server = await startWebServer({ ...injected, createProvider: () => ({ name: 'openai' }),
    sequenceTrial: () => ({ ready: true, revision: 'test' }) })
  t.after(() => server.close())
  const [error] = await eventsFor(server, '输入 2 计算')
  assert.equal(error.type, 'error')
  assert.match(error.message, /Sequence trials require a simulated model/)
  assert.equal(contacts, 0)
})

test('reproducing a case\'s exact initial state on a mock device cannot grant isolated ROM approval', async () => {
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

test('reject live models or missing later cases before setup can send any keys', async () => {
  let contacts = 0
  const host = async () => { contacts++ }
  const sequenceTrial = intent => intent === '一' ? { ready: true, revision: 'test' } : undefined
  const twoTurns = { ...task('一'), prompts: ['一', '二'] }
  for (const [name, source] of [['script', 'real'], ['openai', 'simulated']]) {
    await assert.rejects(trial(twoTurns, {}, { name }, { host, sequenceTrial, source }), /require a simulated model/)
  }
  await assert.rejects(trial(twoTurns, {}, { name: 'script' }, { host, sequenceTrial }), /Missing sequence trial for this turn/)
  assert.equal(contacts, 0)
})

for (const replace of [false, true]) test('HTTP/SSE resumption ' + (replace ? 'cannot cross conversations' : 'completes only missing steps in the same conversation'), async t => {
  const web = await setup([
    ['execute_sequence', { steps: operations.slice(0, 2) }], ['pause_request', { reason: 'unsupported' }],
    ['execute_sequence', { steps: operations.slice(2) }], '4',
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
    assert.deepEqual(web.queries, [])
    assert.deepEqual(second.at(-1).result.keys, ['add'])
    assert.match(JSON.stringify(web.requests[2].messages), /confirmed/)
    assert.ok(web.requests[2].messages[0].content.some(c => c.type === 'image' && c.data === web.f.frames[2].display.pngBase64))
  }
  assert.doesNotMatch(JSON.stringify([second, web.requests]), /fake-untrusted|fake-new-permission|sessionID|inputRevision|[wW]riteID|rawBase64/)
})
