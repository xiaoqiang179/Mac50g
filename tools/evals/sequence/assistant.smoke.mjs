// Use only a scripted provider without live credentials. Keep source passages, images, and real ROM snapshots local.
import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeStackObject } from '../../packages/shared/dist/src/index.js'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { loadHandbook } from '../../packages/mac50g-agent/dist/src/handbook.js'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { sequenceRecordSchema } from '../../packages/mac50g-agent/dist/src/sequence/result.js'
import { withHost } from '../host.mjs'
import { answerText } from './answer-fixture.mjs'
import { fixture, scene, sequenceSuite } from './preflight-fixtures.mjs'
import { matrix, verifyFinal } from './rom-assertions.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'
import { bytes, edgeList, inspect, taps, unlocked } from './trial-device.mjs'

// Set MAC50G_SEQUENCE_LANGUAGE=en to run the English suite on its own isolated host.
const { cases, language, version } = sequenceSuite(process.env.MAC50G_SEQUENCE_LANGUAGE)

// The model reports only observed values and prints. Keep grading targets, values, and raw objects private.
function scriptedProvider(query, submissions, trace, client) {
  return {
    name: 'script', model: 'sequence-trial',
    async complete({ messages, tools, system }) {
      await unlocked(client)
      trace.calls++
      const names = tools.map(t => t.name)
      assert.ok(!names.some(name => ['press_keys', 'hold_key', 'execute_plan', 'enter_rpn',
        'enter_number', 'interpret_request', 'lock_input', 'unlock_input'].includes(name)))
      const user = messages.find(m => m.role === 'user')
      const content = typeof user.content === 'string' ? [{ type: 'text', text: user.content }] : user.content
      assert.equal(content[0].text, query)
      assert.match(system, language === 'en' ? /Answer in English/ : /Answer in Simplified Chinese/)
      const request = JSON.stringify([messages, tools, system])
      assert.ok(!/nibblesBase64|rawBase64|ownerVerified|sessionID|sequenceTrial/.test(request))
      assert.ok(!trace.tokens.some(t => request.includes(t)))
      if (trace.calls === 1) {
        assert.equal(trace.handbook, undefined)
        assert.deepEqual(content, [{ type: 'text', text: query }])
        assert.ok(names.includes('search_manual'))
        assert.ok(!request.includes(JSON.stringify(submissions[0])))
        assert.ok(!/\\?"(?:goals|permit|generations|maxElements)\\?"\s*:/.test(request))
        return { kind: 'tool_calls', calls: [{ id: 'manual', name: 'search_manual', arguments: { query } }] }
      }
      // Require the originals only in the response to the explicit lookup.
      if (trace.calls === 2) {
        const lookup = messages.at(-1)
        assert.equal(lookup.name, 'search_manual')
        assert.equal(lookup.toolCallId, 'manual')
        assert.deepEqual(lookup.content.slice(1), trace.handbook.parts)
      }
      const turn = trace.calls - 2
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
        assert.ok(names.includes(name), 'Tool unavailable to the model ' + name)
        return { kind: 'tool_calls', calls: [{ id, name, arguments: args }] }
      }
      if (turn < submissions.length) {
        return call('sequence-' + (turn + 1), 'execute_sequence', { steps: structuredClone(submissions[turn]) })
      }
      assert.equal(turn, submissions.length)
      const values = trace.replies.at(-1).result.stack.levels.slice(0, -1).map(item => item.value)
      const prints = trace.replies.flatMap(r => r.result.steps).filter(s => s.op.cmd === 'PR1').length
      assert.ok(!names.includes('finish_task'))
      return { kind: 'final', text: answerText(values, prints, language) }
    },
  }
}

async function exercise(client, edges, index) {
  const { id, query } = cases[index]
  const { steps } = fixture(index, language)
  const submissions = id === 'Q12' ? [steps.slice(0, 3), steps.slice(3)] : [steps]
  const offset = edgeList(edges).length
  const checkpoint = createCheckpoint()
  const trace = { calls: 0, replies: [], tokens: [], requests: [], events: [], samples: [] }
  const mcp = {
    listTools: signal => client.listTools(signal),
    async close() { throw Error('A task cannot close the shared isolated host connection') },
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
    intent: query, language, checkpoint, sequenceTrial: sequenceTrial(index, language),
    provider: scriptedProvider(query, submissions, trace, client),
    options: { maxIterations: 4, vision: true }, openCalculator: async () => mcp,
    onEvent: event => trace.events.push(event),
    async lookupHandbook(text, signal) {
      assert.equal(text, query)
      assert.equal(trace.calls, 1)
      assert.equal(trace.handbook, undefined)
      trace.handbook = await loadHandbook(text, signal)
      return trace.handbook
    },
  })
  await unlocked(client)
  assert.equal(result.verified, true, id + ' ' + result.answer)
  assert.equal(result.status, 'verified', id)
  assert.equal(result.answerDelivered, true, id)
  assert.deepEqual(result.values, trace.replies.at(-1).result.stack.levels.slice(0, -1).map(l => l.value), id)
  assert.equal(result.prints, steps.filter(step => step.cmd === 'PR1').length, id)
  assert.equal(result.answer, answerText(result.values, result.prints, language), id)
  const recorded = checkpoint.snapshot()
  assert.equal(recorded.completed, steps.length, id)
  assert.deepEqual(recorded.keys, result.keys, id)
  assert.equal(trace.calls, submissions.length + 2, id)
  assert.equal(trace.replies.length, submissions.length, id)
  assert.ok(trace.handbook, id + ' did not retrieve original passages')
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

// These cases print integers and integer matrices only. Derive each paper delta independently of tool success claims.
function printed(level) {
  if (level.type === 'integer') return Buffer.from(level.value + '\r\n')
  assert.equal(level.type, 'matrix')
  const rows = matrix(level.value).map(row => '[ ' + row.join(' ') + ' ]')
  return Buffer.from('[' + rows.join('\r\n ') + ']\r\n')
}

function verifyTrace(index, trace, before, after, totals) {
  const task = cases[index]
  const { steps, permit } = fixture(index, language)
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
      const label = task.id + ' step ' + (k + 1)
      const samples = trace.samples[k++]
      assert.ok(samples.length >= 2, label + ' lacks two stable readings')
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

test('runAssistant checks retrieval, proposals, execution, and verification on 16 isolated ROM cases and completes only two missing steps in Q12', async t => {
  t.diagnostic('Scripted sequence suite ' + version + ' (' + language + ')')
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
      t.diagnostic(task.id + ' scripted responses ' + trace.calls + ', retrieval ' + mode + ' ' + issues.join(' '))
      before = await inspect(client, true)
      assert.equal(before.identities[0], anchor)
      assert.deepEqual(before.paper, after.paper)
    }
    const { calls, steps, layers, keys, prints, vector, text, none, blocks, figures } = totals
    assert.deepEqual([calls, steps, layers, keys, prints], [49, 76, 205, 439, 7])
    assert.equal(vector + text + none, cases.length)
    t.diagnostic('16 cases, ' + calls + ' scripted responses, ' + steps + ' steps, ' + layers + ' levels, ' +
      keys * 2 + ' in-task key transitions, ' + prints + ' prints, ' + before.paper.bytes + ' paper bytes')
    t.diagnostic('Original retrieval counts by method, vector ' + vector + ', keyword ' + text + ', unavailable ' + none +
      ', ' + blocks + ' passages and ' + figures + ' standalone figures')
  })
})
