// Replay the same request with an offline decision script, real approval SSE and an isolated 2.15 ROM.
// Build the Swift host, agent and MCP first. Run this file serially with node --test.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startWebServer } from '../../packages/mac50g-agent/dist/src/web.js'
import { matrixEntryRows, matrixRows } from '../../packages/mac50g-agent/dist/src/matrix.js'
import { withHost } from '../host.mjs'
import { matrix, rank } from './rom-assertions.mjs'
import { edgeList, inspect, taps, turnOff, unlocked } from './trial-device.mjs'

const intent = '你手动输入一个矩阵，方阵，然后 4 维，并计算其秩'
const literal = '[[1 2 3 4] [0 1 2 3] [2 0 1 0] [1 1 1 1]]'
const chord = key => ({ keys: [{ chord: ['leftShift', key], ms: 100 }] })
const keys = (...keys) => ({ keys })
const repeat = (n, key) => keys(...Array(n).fill(key))
const cells = (...digits) => keys(...digits.flatMap(digit => [digit, 'enter']))
const open = chord('quote')
const select = keys('soft6')
const fill = [
  keys('soft2'), cells('one'), cells('two', 'three', 'four'),
  keys('left'), keys('down'), repeat(3, 'left'),
  cells('zero', 'one', 'two', 'three'), cells('two', 'zero', 'one', 'zero'),
  cells('one', 'one', 'one', 'one'), keys('enter'),
]
const duplicate = [keys('soft3'), select]
const operations = [chord('five'), keys('down'), select]

// Preserve all 22 successful batches from the original editor run, including the
// redundant final editor visit. Wake is a separate, explicitly approved contact.
const replay = [open, ...fill, ...duplicate, ...operations, repeat(8, 'down'), repeat(8, 'down'),
  repeat(7, 'up'), select, open, keys('on')].map(step => [step])
const navigate = [...operations, repeat(9, 'down')]
const split = [[open], fill, duplicate, navigate, [select]]
const grouped = [[open, ...fill], [...duplicate, ...navigate], [select]]
const direct = [[{ push: literal }, { cmd: 'DUP' }, { cmd: 'RANK' }]]

function expectedEdges(groups, legends) {
  const edges = []
  if (groups === replay) edges.push(...taps(['on']))
  for (const step of groups.flat()) {
    if (step.push) edges.push(...taps(matrixEntryRows(matrixRows(step.push)).flat()))
    else if (step.cmd) {
      const command = [...step.cmd].flatMap(letter => ['alpha', legends.find(cap => cap.alpha === letter).key])
      edges.push(...taps([...command, 'enter']))
    } else {
      for (const gesture of step.keys) {
        if (typeof gesture === 'string') edges.push(...taps([gesture]))
        else edges.push(...gesture.chord.map(key => '>' + key), ...gesture.chord.toReversed().map(key => '<' + key))
      }
    }
  }
  return edges
}

function scriptedModel(client, groups, stats) {
  const pending = groups.map(group => group.slice())
  let previous
  return {
    name: 'script', async listModels() { return [] },
    async complete({ messages, tools, system }) {
      await unlocked(client)
      stats.calls++
      stats.inputBytes += Buffer.byteLength(JSON.stringify({ messages, tools, system }))
      const last = messages.at(-1)
      const call = (name, args = {}) => {
        assert.ok(tools.some(tool => tool.name === name), name)
        return { kind: 'tool_calls', calls: [{ id: 'local-' + stats.calls, name, arguments: args }] }
      }
      if (last.role === 'user') return call('read_calculator')
      assert.equal(last.role, 'tool_result')
      const data = JSON.parse(last.content)
      assert.equal(data.error, undefined, JSON.stringify([stats.calls, data.error, data.kind, data.hint]))
      if (data.shutdown) return call('operate_calculator', { purpose: 'Wake and observe the device.', steps: [keys('on')] })
      if (data.wake) {
        assert.equal(data.wake, 'confirmed')
        assert.equal(data.taskInputSent, false)
      } else if (previous) assert.equal(data.remaining, 0, 'Predictable batch stopped before its boundary')
      if (!pending.length) {
        assert.equal(data.kind, 'mainStack')
        return { kind: 'final', text: data.stack.levels[0].value }
      }
      previous = pending.shift()
      // Confirm the observed selection before using the live soft key. A
      // predicted menu coordinate cannot confirm the next action.
      if ((groups === grouped || groups === split) && !pending.length) {
        assert.equal(data.kind, 'menu')
        assert.match(data.focus.text, /\.RANK$/)
        const label = data.display.softkeys[5]
        assert.equal(label, 'OK')
        previous = [{ ...select, expecting: { kind: data.kind, focus: data.focus, label } }]
      }
      stats.batches++
      return call('operate_calculator', { purpose: 'Enter the square matrix, keep a copy and calculate its rank.', steps: previous })
    },
  }
}

async function submit(server, automatic, stats) {
  const post = (path, body) => fetch(server.url + '/api/' + path, {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(180_000),
  })
  const stream = await post('run', { intent, provider: 'openai', model: 'offline', apiKey: 'fixture',
    conversationId: 'local', vision: false, language: 'zh-Hans' })
  assert.equal(stream.status, 200)
  let buffer = '', result
  for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
    const frames = (buffer + chunk).split('\n\n')
    buffer = frames.pop()
    for (const frame of frames) {
      const event = JSON.parse(frame.slice(6))
      if (event.type === 'error' || event.type === 'cancelled') assert.fail(event.message)
      if (event.type === 'done') result = event.result
      if (event.type === 'tool_result' && event.name === 'operate_calculator') {
        stats.receipts.push(...(event.result?.receipts ?? []))
      }
      if (event.type !== 'confirmation') continue
      const start = performance.now()
      assert.equal(event.kind, 'task')
      const auto = automatic && !event.highImpact
      const response = await post('confirm', { id: event.id, approved: true, ...(auto && { source: 'automatic' }) })
      assert.equal(response.status, 200)
      await response.json()
      if (auto) stats.automatic++
      else stats.manualAt.push(stats.batches)
      stats.approvalMs += performance.now() - start
    }
  }
  assert.ok(result, 'Missing terminal result')
  return result
}

async function verify(client, groups, before, result, stats, edges) {
  assert.equal(result.status, 'verified', result.answer)
  assert.equal(result.answerDelivered, true)
  assert.equal(stats.receipts.length, groups.flat().length)
  const actual = edgeList(edges)
  assert.deepEqual(actual, expectedEdges(groups, stats.legends))
  assert.deepEqual(result.keys, actual.filter(key => key.startsWith('>')).map(key => key.slice(1)))
  if (groups !== direct) {
    const [opened, toggled] = stats.receipts
    const [left, down, first] = stats.receipts.slice(4, 7)
    assert.equal(opened.kind, 'editor')
    assert.notDeepEqual(toggled.display.softkeys, opened.display.softkeys)
    assert.match(left.display.text, /1-4:/)
    assert.match(down.display.text, /2-4:/)
    assert.match(first.display.text, /2-1:/)
    assert.ok(stats.receipts.some(item => item.focus?.text.endsWith('.DUP')))
    assert.ok(stats.receipts.some(item => item.focus?.text.endsWith('.RANK')))
  }
  const operands = stats.receipts.filter(item => item.kind === 'mainStack')
  assert.equal(operands[0].stack.levels[0].value, literal)
  assert.deepEqual(operands[1].stack.levels.slice(0, 2).map(level => level.value), [literal, literal])
  const after = await inspect(client)
  assert.equal(after.device.sessionID, before.device.sessionID)
  assert.deepEqual(after.identities.slice(2), before.identities)
  assert.deepEqual(after.paper, before.paper)
  const [top, object] = after.stack.levels
  assert.equal(object.type, 'matrix')
  assert.deepEqual(matrix(object.value), matrix(literal))
  const measuredRank = String(rank(matrix(object.value).map(row => row.map(BigInt))))
  assert.equal(top.value, measuredRank)
  assert.equal(result.answer, top.value)
  assert.ok(after.frame.display.text.split('\n').includes('1: ' + measuredRank), after.frame.display.text)
}

// Exclude ROM boot, fixture entry and independent grading from measured time.
// Approval replies are immediate simulations, and input bytes are not billable token counts.
for (const [route, groups, automatic] of [
  ['original', replay, true], ['editor split', split, true], ['editor', grouped, true],
  ['direct', direct, true], ['direct', direct, false],
]) {
  test('Matrix rank via ' + route + ' in ' + (automatic ? 'Auto-run' : 'manual mode'), async t => {
    const logs = await mkdtemp(join(tmpdir(), 'm50-efficiency-'))
    const previous = process.env.MAC50G_AGENT_LOG_DIR
    process.env.MAC50G_AGENT_LOG_DIR = logs
    t.after(async () => {
      if (previous === undefined) delete process.env.MAC50G_AGENT_LOG_DIR
      else process.env.MAC50G_AGENT_LOG_DIR = previous
      await rm(logs, { recursive: true, force: true })
    })
    await withHost(['seven', 'three', 'enter', 'four', 'zero', 'eight', 'enter', 'toolbox'], async (client, edges) => {
      const before = await inspect(client)
      const { legends } = await client.callTool('get_capabilities', {})
      if (groups === replay) await turnOff(client, before.stack.depth)
      const offset = edges().length
      const stats = { calls: 0, batches: 0, inputBytes: 0, manualAt: [], automatic: 0, approvalMs: 0,
        previewMs: 0, receipts: [], legends }
      const server = await startWebServer({
        port: 0, socketPath: '', serverEntry: '', webDist: logs, maxIterations: 64,
        createMCPClient: () => ({
          listTools: client.listTools.bind(client), callTool: client.callTool.bind(client),
          async preview(...args) {
            const start = performance.now()
            try { return await client.preview(...args) }
            finally { stats.previewMs += performance.now() - start }
          },
          async close() {},
        }),
        createProvider: () => scriptedModel(client, groups, stats),
      })
      try {
        const started = performance.now()
        const result = await submit(server, automatic, stats)
        const elapsedMs = Math.round(performance.now() - started)
        await verify(client, groups, before, result, stats, () => edges().slice(offset))
        const { calls, batches, inputBytes, manualAt, automatic: auto, approvalMs, previewMs } = stats
        t.diagnostic(JSON.stringify({ route, calls, batches, inputBytes, manual: manualAt.length, auto,
          contacts: result.keys.length, elapsedMs, approvalMs: Math.round(approvalMs),
          previewMs: Math.round(previewMs), rank: result.answer }))
        // Batch zero is the separate wake. Only manual mode should prompt at batch one.
        assert.deepEqual(manualAt, groups === replay ? [0] : automatic ? [] : [1])
        assert.equal(auto, automatic ? 1 : 0)
        assert.equal(batches, groups.length)
        if (groups === direct || groups === grouped) assert.ok(calls >= 3 && calls <= 5)
      } finally {
        await server.close()
      }
    })
  })
}
