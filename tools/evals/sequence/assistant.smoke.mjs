// 只使用脚本供应商，不接收真实模型凭据。原文、图片和真实 ROM 快照都留在本机。
import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeStackObject } from '../../packages/shared/dist/src/index.js'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { loadHandbook } from '../../packages/mac50g-agent/dist/src/handbook.js'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { sequenceRecordSchema } from '../../packages/mac50g-agent/dist/src/sequence/result.js'
import { withHost } from '../host.mjs'
import { cases } from './cases.mjs'
import { finishArgs } from './finish-fixture.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'
import { matrix, verifyFinal } from './rom-assertions.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'
import { bytes, edgeList, inspect, taps, unlocked } from './trial-device.mjs'

// 模型仅从上轮工具结果读出声称完成的值，判题所依据的目标、数值和原始对象不传给模型。
function scriptedProvider(query, submissions, trace, client) {
  return {
    name: 'script', model: 'sequence-trial',
    async complete({ messages, tools, system }) {
      await unlocked(client)
      const turn = trace.calls++
      const names = tools.map(t => t.name)
      assert.ok(!names.some(name => ['press_keys', 'hold_key', 'execute_plan', 'enter_rpn',
        'enter_number', 'interpret_request', 'lock_input', 'unlock_input'].includes(name)))
      const user = messages.find(m => m.role === 'user')
      const content = typeof user.content === 'string' ? [{ type: 'text', text: user.content }] : user.content
      assert.ok(content[0].text.includes(query))
      const { parts } = trace.handbook
      if (parts.length) assert.deepEqual(content.slice(-parts.length), parts)
      const request = JSON.stringify([messages, tools, system])
      assert.ok(!/nibblesBase64|rawBase64|ownerVerified|sessionID|sequenceTrial/.test(request))
      assert.ok(!trace.tokens.some(t => request.includes(t)))
      if (!turn) {
        assert.ok(!request.includes(JSON.stringify(submissions[0])))
        assert.ok(!/\\?"(?:goals|permit|generations|maxElements)\\?"\s*:/.test(request))
      }
      const replies = messages.filter(m => m.role === 'tool_result' && m.name === 'execute_sequence')
      assert.equal(replies.length, turn)
      if (turn) {
        const latest = replies.at(-1)
        assert.equal(latest.toolCallId, 'sequence-' + turn)
        assert.deepEqual(latest.content.map(part => part.type), ['text', 'image'])
        const [text, lcd] = latest.content
        const result = JSON.parse(text.text)
        const input = { steps: submissions[turn - 1] }
        sequenceRecordSchema.parse({ input, reply: { result, lcd } })
        assert.equal(result.status, 'completed', JSON.stringify(result.error))
        trace.replies.push({ result, lcd })
      }
      const call = (id, name, args) => {
        assert.ok(names.includes(name), '未向模型提供 ' + name)
        return { kind: 'tool_calls', calls: [{ id, name, arguments: args }] }
      }
      if (turn < submissions.length) {
        return call('sequence-' + (turn + 1), 'execute_sequence', { steps: structuredClone(submissions[turn]) })
      }
      assert.equal(turn, submissions.length)
      const values = trace.replies.at(-1).result.stack.levels.slice(0, -1).map(item => item.value)
      const prints = trace.replies.flatMap(r => r.result.steps).filter(s => s.op.cmd === 'PR1').length
      return call('verify', 'finish_task', finishArgs(values, prints))
    },
  }
}

async function exercise(client, edges, index) {
  const { id, query } = cases[index]
  const { steps } = fixture(index)
  const submissions = id === 'Q12' ? [steps.slice(0, 3), steps.slice(3)] : [steps]
  const offset = edgeList(edges).length
  const checkpoint = createCheckpoint()
  const trace = { calls: 0, replies: [], tokens: [], requests: [], events: [], samples: [] }
  const mcp = {
    listTools: signal => client.listTools(signal),
    async close() { throw Error('任务不得关闭隔离宿主的共享连接') },
    async callTool(name, args, signal) {
      const value = await client.callTool(name, args, signal)
      if (name === 'lock_input') trace.tokens.push(value.token)
      if (name === 'press_keys') {
        assert.deepEqual(value.accepted, args.keys, id)
        trace.requests.push(args.keys)
        trace.samples.push([])
      }
      if (name === 'read_stack_snapshot' && trace.samples.length) trace.samples.at(-1).push(value)
      return value
    },
  }
  const result = await runAssistant({
    intent: query, checkpoint, sequenceTrial: sequenceTrial(index), provider: scriptedProvider(query, submissions, trace, client),
    options: { maxIterations: 4, vision: true }, openCalculator: async () => mcp,
    onEvent: event => trace.events.push(event),
    async lookupHandbook(text, signal) {
      assert.equal(text, query)
      assert.equal(trace.calls, 0)
      assert.equal(trace.handbook, undefined)
      trace.handbook = await loadHandbook(text, signal)
      return trace.handbook
    },
  })
  await unlocked(client)
  assert.equal(result.verified, true, id + ' ' + result.answer)
  assert.equal(result.status, 'verified', id)
  assert.equal(result.completion, 'complete', id)
  const recorded = checkpoint.snapshot()
  assert.equal(recorded.completed, steps.length, id)
  assert.deepEqual(recorded.keys, result.keys, id)
  assert.equal(trace.calls, submissions.length + 1, id)
  assert.equal(trace.replies.length, submissions.length, id)
  assert.ok(trace.handbook, id + ' 未检索原文')
  const events = trace.events.filter(e => e.type === 'tool_result' && e.name === 'execute_sequence')
  assert.deepEqual(events.map(e => e.result), trace.replies.map(r => r.result))
  const visible = JSON.stringify([trace.events, recorded])
  assert.ok(!/nibblesBase64|rawBase64|iVBORw0KGgo|ownerVerified|sessionID/.test(visible))
  assert.ok(!trace.tokens.some(t => visible.includes(t)))
  const actual = edgeList(edges).slice(offset)
  assert.deepEqual(actual, taps(trace.requests.flat()), id)
  assert.deepEqual(result.keys, trace.requests.flat(), id)
  return trace
}

// 本题组只打印整数及整数矩阵。独立计算预期的逐次纸带增量，不能以工具声称的成功为依据。
function printed(level) {
  if (level.type === 'integer') return Buffer.from(level.value + '\r\n')
  assert.equal(level.type, 'matrix')
  const rows = matrix(level.value).map(row => '[ ' + row.join(' ') + ' ]')
  return Buffer.from('[' + rows.join('\r\n ') + ']\r\n')
}

function verifyTrace(index, trace, before, after, totals) {
  const task = cases[index]
  const { steps, permit } = fixture(index)
  const plan = preflightSequence({ steps }, permit, scene)
  assert.deepEqual(trace.requests, plan.steps.map(s => s.keys), task.id)
  const observed = trace.replies.flatMap(r => r.result.steps)
  assert.deepEqual(observed.map(s => s.op), steps, task.id)
  assert.deepEqual(after.stack, observed.at(-1).stack)
  assert.equal(after.identities.at(-1), before.identities[0])
  assert.equal(after.device.sessionID, before.device.sessionID)
  let paper = bytes(before.paper), stack = before.stack, generated, k = 0
  for (const { result, lcd } of trace.replies) {
    const start = paper.length
    let raw
    for (const step of result.steps) {
      const label = task.id + ' 第 ' + (k + 1) + ' 步'
      const samples = trace.samples[k++]
      assert.ok(samples.length >= 2, label + ' 未做稳定双读')
      raw = samples.at(-1)
      const prior = samples.at(-2)
      assert.equal(raw.ownerVerified, true, label)
      assert.equal(raw.sessionID, before.device.sessionID, label)
      assert.deepEqual(prior.levels, raw.levels, label)
      assert.deepEqual(prior.printer, raw.printer, label)
      assert.equal(prior.display.pixelsBase64, raw.display.pixelsBase64, label)
      assert.equal(raw.depth, step.stack.depth, label)
      assert.deepEqual(raw.levels.map(({ level, nibblesBase64 }) =>
        ({ level, ...decodeStackObject(nibblesBase64) })), step.stack.levels, label)
      assert.equal(raw.printer.paperID, before.paper.paperID, label)
      if (step.op.cmd === 'PR1') {
        paper = Buffer.concat([paper, printed(stack.levels[0])])
        totals.prints++
      }
      assert.deepEqual(bytes(raw.printer), paper, label)
      stack = step.stack
      if (step.op.cmd === 'RANM') generated = matrix(stack.levels[0].value)
      totals.layers += raw.depth
      totals.steps++
    }
    assert.equal(lcd.data, raw.display.pngBase64, task.id)
    const { text, softkeys } = result.display
    assert.equal(text + '\n' + softkeys.map((s, i) => 'F' + (i + 1) + ': ' + s).join(' | '), raw.display.text)
    const delta = paper.subarray(start)
    assert.deepEqual(result.printer, { available: true, bytes: delta.length,
      text: delta.toString('ascii').replace(/\r\n$/, '').replaceAll('\r\n', '\n') })
  }
  assert.deepEqual(bytes(after.paper), paper)
  verifyFinal(task, after.stack, generated)
  totals.calls += trace.calls
  totals.keys += trace.requests.flat().length
  const { mode, blocks, issues } = trace.handbook.summary
  if (mode === 'none') assert.ok(issues.length > 0)
  totals[mode]++
  totals.blocks += blocks.length
  totals.figures += trace.handbook.parts.filter(p => p.type === 'image').length
}

test('隔离 ROM 经 runAssistant 验证 16 题检索、提案、执行、复核及 Q12 只补欠缺两步', async t => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const totals = { calls: 0, keys: 0, steps: 0, layers: 0, prints: 0,
      vector: 0, text: 0, none: 0, blocks: 0, figures: 0 }
    let before = await inspect(client)
    const anchor = before.identities[0]
    assert.equal(before.paper.bytes, 0)
    for (const [index, task] of cases.entries()) {
      assert.deepEqual(before.stack, scene.stack)
      const trace = await exercise(client, edges, index)
      const after = await inspect(client)
      verifyTrace(index, trace, before, after, totals)
      const { mode, issues } = trace.handbook.summary
      t.diagnostic(task.id + ' 模拟响应 ' + trace.calls + ' 次，检索 ' + mode + ' ' + issues.join(' '))
      before = await inspect(client, true)
      assert.equal(before.identities[0], anchor)
      assert.deepEqual(before.paper, after.paper)
    }
    const { calls, steps, layers, keys, prints, vector, text, none, blocks, figures } = totals
    assert.deepEqual([calls, steps, layers, keys, prints], [33, 76, 205, 439, 7])
    assert.equal(vector + text + none, cases.length)
    t.diagnostic('16 题共 ' + calls + ' 次脚本模型响应，' + steps + ' 步，' + layers + ' 层，' +
      keys * 2 + ' 个题内边沿，' + prints + ' 次打印，纸带 ' + before.paper.bytes + ' 字节')
    t.diagnostic('原文检索向量 ' + vector + '、关键词 ' + text + '、不可用 ' + none +
      '，共 ' + blocks + ' 个原文块和 ' + figures + ' 张独立插图')
  })
})
