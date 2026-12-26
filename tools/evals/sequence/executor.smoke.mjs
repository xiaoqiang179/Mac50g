// The production tool owns locking, input, and readback. The test only sets up, observes MCP and worker transitions, and restores the stack.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { decodeStackObject } from '../../packages/shared/dist/src/index.js'
import { CalculatorSession } from '../../packages/mac50g-agent/dist/src/calculator-session.js'
import { createToolExecutor } from '../../packages/mac50g-agent/dist/src/tool-executor.js'
import { authorizeSequence } from '../../packages/mac50g-agent/dist/src/sequence/execute.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { sequenceRecordSchema } from '../../packages/mac50g-agent/dist/src/sequence/result.js'
import { withHost } from '../host.mjs'
import { cases, expectedStack, initial } from './cases.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'
import { matrix, verifyFinal } from './rom-assertions.mjs'

const setup = ['seven', 'three', 'enter']
const edgeList = edges => edges().map(e => (e.down ? '>' : '<') + e.key)
const taps = keys => keys.flatMap(key => ['>' + key, '<' + key])
const rawPaper = p => Buffer.from(p.rawBase64, 'base64')
const read = host => readSequenceSnapshot(host, { intervalMs: 70, timeoutMs: 8500 })

async function released(client) {
  const status = await client.callTool('get_status', {})
  assert.equal(status.inputLocked, false)
  assert.deepEqual(status.heldKeys, [])
}

async function observe(client, restore = false) {
  await released(client)
  const session = new CalculatorSession(client)
  await session.lock(30000)
  try {
    const host = session.tools
    let current = await read(host)
    assert.equal(current.issue, undefined)
    assert.equal(current.device?.ownerVerified, true)
    if (restore) {
      // Drop only new levels. Confirm restoration before sampling the next baseline. Preserve paper and random state.
      while (current.stack.depth > 1) {
        const prior = current
        const receipt = await host.callTool('press_keys', { keys: ['backspace'], holdMs: 60, intervalMs: 180,
          sessionID: current.device.sessionID })
        assert.deepEqual(receipt.accepted, ['backspace'])
        current = await read(host)
        assert.equal(current.issue, undefined)
        assert.deepEqual(current.identities, prior.identities.slice(1))
        assert.deepEqual(current.paper, prior.paper)
      }
      assert.deepEqual(current.stack, scene.stack)
    }
    return current
  } finally {
    await session.close()
    await released(client)
  }
}

function fixturePlan(data, before) {
  const plan = preflightSequence({ steps: data.steps }, data.permit,
    { ...scene, stack: before.stack, identities: before.identities })
  assert.ok('steps' in plan, plan.result?.error?.message)
  return plan.steps
}

// Observe raw snapshots below the tool layer without adding readbacks to the executor.
// Compare credentials only for equality and never print them on failure.
async function invoke(client, edges, before, data, id, fault) {
  const controller = new AbortController()
  const calls = [], requests = [], receipts = [], frames = [[]]
  const successor = new CalculatorSession(client)
  const offset = edgeList(edges).length
  let token, delayed, late, badOwner = false, injected = false
  const mcp = {
    listTools: signal => client.listTools(signal),
    close: async () => { calls.push('close') },
    async callTool(name, args, signal) {
      calls.push(name)
      if (['read_stack_snapshot', 'press_keys', 'cancel', 'unlock_input'].includes(name)) {
        if (!token || args.token !== token) badOwner = true
      }
      if (name !== 'press_keys') {
        const value = await client.callTool(name, args, signal)
        if (name === 'lock_input') token = value.token
        if (name === 'read_stack_snapshot') frames.at(-1).push(value)
        if (name === 'cancel' && delayed) {
          // Deliver out of order after the host acknowledges cancellation. Reusing the aborted signal would let the SDK block delivery.
          const request = delayed
          delayed = undefined
          const refused = await client.callTool('press_keys', request).then(() => false,
            error => error.message.includes('input stopped for this lock'))
          const probe = await client.callTool('read_stack_snapshot', { token })
          late = { stopped: args.stopInput === true && value.ok === true && value.inputStopped === true,
            refused, readable: probe.ownerVerified === true && probe.sessionID === before.device.sessionID }
          injected = true
        }
        return value
      }

      if (args.sessionID !== before.device.sessionID) badOwner = true
      requests.push([...args.keys])
      frames.push([])
      const kind = requests.length === fault?.step ? fault.kind : undefined
      if (kind === 'late') {
        delayed = structuredClone(args)
        if (fault.abort) controller.abort()
        throw Error('Isolated test held a request and dropped its receipt')
      }
      const actual = kind === 'partial' ? { ...args, keys: args.keys.slice(0, 1) } : args
      const receipt = await client.callTool(name, actual, signal)
      receipts.push(receipt.accepted)
      if (kind) {
        // A queue receipt can precede the last key release. Verify the effect under the same lock before dropping the receipt.
        const settled = await read({ callTool: (method, params, stop) => client.callTool(method,
          method === 'read_stack_snapshot' ? { ...params, token } : params, stop) })
        injected = !settled.issue && settled.device?.sessionID === before.device.sessionID
        if (kind === 'disturb') {
          // The fixture injects real keys after step one. Count these separately from tool requests.
          const extra = await client.callTool(name, { ...args, keys: fault.keys, intervalMs: 300 })
          injected &&= !extra.cancelled && extra.accepted.join() === fault.keys.join()
          await delay(300)
        }
        if (kind === 'lost') throw Error('Isolated test dropped a key receipt')
        if (kind === 'abort') controller.abort()
        if (kind === 'takeover') {
          await client.callTool('unlock_input', { token })
          await successor.lock(30000)
        }
      }
      return receipt
    },
  }

  const sequence = authorizeSequence(before, () => ({ revision: id, permit: data.permit, ready: true, cas: scene.cas }))
  const executor = createToolExecutor(await client.listTools(), {
    mcp, keys: [], sequence, signal: controller.signal,
  })
  assert.deepEqual(executor.tools.map(t => t.name), ['execute_sequence'])
  const input = { steps: data.steps }
  const call = { id, name: 'execute_sequence', arguments: input }
  try {
    const reply = await executor.execute(call)
    assert.ok(!token || !JSON.stringify(reply).includes(token), id + ' tool receipt contains a token')
    sequenceRecordSchema.parse({ input, reply })
    if (fault?.kind === 'lost') {
      // A new call ID cannot reuse the same grant. Check every key the worker actually received below.
      const retry = await executor.execute({ ...call, id: id + '-retry' })
      assert.equal(retry.result.status, 'rejected', id)
      assert.equal(retry.result.error.inputSent, false, id)
    }
    if (fault?.step) assert.equal(injected, true, id + ' failed to inject the fault')
    if (fault?.kind === 'takeover') {
      const next = await read(successor.tools)
      assert.equal(next.device?.ownerVerified, true, id + ' previous task released the new lock')
      assert.equal(next.stack.levels[0].value, '83')
    }
    assert.equal(badOwner, false, id + ' session owner mismatch')
    assert.ok(!calls.includes('close') && !calls.includes('hold_key'))
    if (fault?.kind === 'invalid') assert.ok(!calls.includes('lock_input'))
    else {
      assert.equal(calls.filter(c => c === 'lock_input').length, 1, id)
      assert.equal(calls.filter(c => c === 'unlock_input').length, 1, id)
      assert.ok(calls.lastIndexOf('cancel') > calls.lastIndexOf('press_keys'), id)
      assert.ok(calls.lastIndexOf('cancel') < calls.lastIndexOf('unlock_input'), id)
    }
    return { reply, frames, requests, receipts, late, actual: edgeList(edges).slice(offset) }
  } finally {
    await successor.close()
    await released(client)
  }
}

function stable(samples, before, label) {
  assert.ok(samples.length >= 2, label + ' lacks paired readings')
  const [a, b] = samples.slice(-2)
  for (const raw of [a, b]) {
    assert.equal(raw.available, true, label)
    assert.equal(raw.ownerVerified, true, label)
    assert.equal(raw.sessionID, before.device.sessionID, label)
    assert.equal(raw.modifiers, 0, label)
    assert.equal(raw.depth, raw.levels.length, label)
    assert.equal(raw.display.text.split('\n')[0], initial.header, label)
    assert.equal(raw.printer.paperID, before.paper.paperID, label)
    assert.equal(raw.printer.graphicsLineCount, 0, label)
  }
  assert.deepEqual(a.levels, b.levels, label)
  assert.deepEqual(a.printer, b.printer, label)
  assert.equal(a.display.pixelsBase64, b.display.pixelsBase64, label)
  return b
}

function printBytes(level) {
  // Independently build the complete bytes for each PR1. These 16 cases print only integers and integer matrices.
  if (level.type === 'integer') return Buffer.from(level.value + '\r\n')
  assert.equal(level.type, 'matrix')
  const rows = matrix(level.value).map(row => '[ ' + row.join(' ') + ' ]')
  return Buffer.from('[' + rows.join('\r\n ') + ']\r\n')
}

test('the production executor checks locks, key transitions, every stack object, paper, and final LCD on 16 isolated ROM cases', async t => {
  await withHost(setup, async (client, edges) => {
    let before = await observe(client), steps = 0, layers = 0, prints = 0, keys = 0
    assert.deepEqual(before.stack, scene.stack)
    assert.equal(before.paper.bytes, 0)
    const anchor = before.identities[0]
    for (const [i, task] of cases.entries()) {
      const data = fixture(i)
      const plan = fixturePlan(data, before)
      const { reply, frames, requests, receipts, actual } = await invoke(client, edges, before, data, task.id)
      assert.equal(reply.result.status, 'completed', task.id + ' ' + reply.result.error?.message)
      assert.deepEqual(requests, plan.map(s => s.keys), task.id)
      assert.deepEqual(receipts, requests, task.id)
      assert.deepEqual(actual, taps(requests.flat()), task.id)
      keys += requests.flat().length

      let raw = stable(frames[0], before, task.id), generated
      assert.deepEqual(raw.printer, before.paper)
      assert.equal(createHash('sha256').update(raw.levels[0].nibblesBase64, 'base64').digest('hex'), anchor)
      const objects = new Map()
      for (const [j, step] of plan.entries()) {
        const label = task.id + ' step ' + step.step
        const prior = raw
        raw = stable(frames[j + 1], before, label)
        const stack = reply.result.steps[j].stack
        assert.equal(raw.depth, step.expected.length, label)
        assert.equal(stack.depth, raw.depth, label)
        assert.equal(createHash('sha256').update(raw.levels.at(-1).nibblesBase64, 'base64').digest('hex'), anchor, label)
        raw.levels.forEach(({ nibblesBase64, nibbleCount, level }, k) => {
          assert.equal(level, k + 1, label)
          assert.equal(nibbleCount, Buffer.byteLength(nibblesBase64, 'base64'), label)
          const ref = step.expected[k]
          if (!objects.has(ref)) objects.set(ref, nibblesBase64)
          assert.equal(nibblesBase64, objects.get(ref), label)
          assert.deepEqual(stack.levels[k], { level, ...decodeStackObject(nibblesBase64) }, label)
        })
        if (step.op.cmd === 'RANM') generated = matrix(stack.levels[0].value)
        const added = step.print ? printBytes(reply.result.steps[j - 1].stack.levels[0]) : Buffer.alloc(0)
        assert.deepEqual(rawPaper(raw.printer), Buffer.concat([rawPaper(prior.printer), added]), label)
        if (step.print) prints++
        steps++
        layers += raw.depth
      }

      verifyFinal(task, reply.result.stack, generated)
      const delta = rawPaper(raw.printer).subarray(before.paper.bytes)
      assert.deepEqual(reply.result.printer, { available: true, bytes: delta.length,
        text: delta.toString('ascii').replace(/\r\n$/, '').replaceAll('\r\n', '\n') }, task.id)
      const { text, softkeys } = reply.result.display
      assert.deepEqual(softkeys, ['EDIT', 'VIEW', 'RCL', 'STO►', 'PURGE', 'CLEAR'])
      assert.equal(text + '\n' + softkeys.map((s, i) => 'F' + (i + 1) + ': ' + s).join(' | '), raw.display.text, task.id)
      assert.equal(reply.lcd.data, raw.display.pngBase64, task.id)
      before = await observe(client, true)
      assert.equal(before.identities[0], anchor)
      assert.deepEqual(before.paper, raw.printer)
    }
    assert.deepEqual([steps, layers, prints, keys], [76, 205, 7, 439])
    t.diagnostic('16 cases, ' + steps + ' steps, ' + layers + ' levels, ' + prints + ' prints, ' +
      before.paper.bytes + ' paper bytes, ' + keys + ' in-task keys, ' + keys * 2 + ' press and release transitions')
  })
})

test('the isolated ROM rejects late keys after cancellation but allows readback and unlock under the same lock', async () => {
  await withHost(setup, async (client, edges) => {
    const before = await observe(client)
    const data = fixture(0)
    const first = fixturePlan(data, before)[0]
    for (const abort of [false, true]) {
      const label = abort ? 'explicit cancellation' : 'lost receipt'
      const { reply, requests, actual, late, frames } = await invoke(client, edges, before, data, label,
        { kind: 'late', step: 1, abort })
      assert.deepEqual(late, { stopped: true, refused: true, readable: true }, label)
      assert.deepEqual(requests, [first.keys], label)
      assert.deepEqual(actual, [], label)
      assert.equal(reply.result.status, 'unknown', label)
      assert.equal(reply.result.executed, 0, label)
      assert.equal(reply.result.error.inputSent, null, label)
      assert.equal(reply.result.error.code, abort ? 'cancelled' : 'receipt_lost', label)
      if (!abort) {
        stable(frames[1], before, label)
        assert.deepEqual(reply.result.stack, before.stack, label)
        assert.deepEqual(reply.result.printer, { available: true, bytes: 0, text: '' }, label)
        assert.deepEqual(reply.lcd, before.frame.lcd, label)
      }
      // Acquire a fresh lock to catch old requests that reach the worker only after unlock.
      assert.deepEqual(await observe(client), before, label)
      assert.deepEqual(edgeList(edges), [], label)
    }
  })
})

test('isolated ROM fault injection checks actual keys after rejection, lost receipts, partial input, cancellation, and lock replacement', async t => {
  await withHost(setup, async (client, edges) => {
    let before = await observe(client)
    assert.deepEqual(before.stack, scene.stack)
    const anchor = before.identities[0]
    const invalid = fixture(13)
    invalid.steps.push({ cmd: 'PRINT' })
    const rejected = await invoke(client, edges, before, invalid, 'invalid', { kind: 'invalid' })
    assert.equal(rejected.reply.result.status, 'rejected')
    assert.equal(rejected.reply.result.error.step, invalid.steps.length)
    assert.deepEqual(rejected.requests, [])
    assert.deepEqual(rejected.actual, [])
    for (const fault of [
      { kind: 'lost', index: 13, step: 2 }, // After RANM, never resend or continue to DET and PR1.
      { kind: 'lost', index: 12, step: 4 }, // A second print is planned after the first PR1.
      { kind: 'abort', index: 0, step: 1 },
      { kind: 'takeover', index: 0, step: 1 },
      { kind: 'partial', index: 0, step: 2 },
    ]) {
      const data = fixture(fault.index)
      const label = cases[fault.index].id + '-' + fault.kind
      if (fault.kind === 'partial') {
        // SQ accepts only left shift. Run this last to preserve the interrupted state without clearing the modifier.
        data.steps = [data.steps[0], { cmd: 'SQ' }, { cmd: 'DUP' }]
      }
      const want = fixturePlan(data, before).slice(0, fault.step).map(s => s.keys)
      const { reply, requests, receipts, actual } = await invoke(client, edges, before, data, label, fault)
      assert.deepEqual(requests, want, label)
      if (fault.kind === 'partial') want[1] = ['leftShift']
      assert.deepEqual(receipts, want, label)
      assert.deepEqual(actual, taps(want.flat()), label)
      const { result } = reply
      assert.equal(result.status, fault.kind === 'partial' ? 'interrupted' : 'unknown', label)
      assert.equal(result.error.step, fault.step, label)
      assert.equal(result.executed, fault.step - 1, label)
      assert.equal(result.steps.length, fault.step, label)
      assert.equal(result.error.inputSent, ['lost', 'abort'].includes(fault.kind) ? null : true, label)

      const after = await observe(client)
      assert.equal(after.identities.at(-1), anchor, label)
      if (fault.index === 13) {
        assert.equal(after.stack.depth, 2, label)
        assert.equal(after.stack.levels[0].type, 'matrix', label)
        assert.ok(expectedStack(cases[13], matrix(after.stack.levels[0].value)), label)
      } else {
        const expected = fault.index === 12 ? ['289', '17', '73'] : ['83', '73']
        assert.deepEqual(after.stack.levels.map(s => s.value), expected, label)
      }
      const printed = fault.index === 12 ? '289\r\n' : ''
      assert.equal(after.paper.paperID, before.paper.paperID, label)
      assert.deepEqual(rawPaper(after.paper), Buffer.concat([rawPaper(before.paper), Buffer.from(printed)]), label)
      if (fault.kind === 'lost') {
        assert.deepEqual(result.stack, after.stack, label)
        assert.deepEqual(result.printer, { available: true, bytes: printed.length, text: printed.trim() }, label)
        assert.equal(reply.lcd.data, after.frame.lcd.data, label)
      }
      if (fault.kind === 'takeover') {
        assert.equal(result.stack, null, label)
        assert.equal(reply.lcd, null, label)
      }
      if (fault.kind === 'partial') {
        assert.equal(after.device.modifiers, 1)
        assert.equal(result.error.code, 'partial_press')
        assert.deepEqual(result.stack, after.stack)
        t.diagnostic(label + ' partial input, left shift preserved, ' + actual.length + ' key transitions')
        continue
      }
      const previous = before
      before = await observe(client, true)
      assert.equal(before.identities[0], anchor, label)
      if (printed) {
        // Restoring the stack leaves new paper. Even a new grant must recheck the baseline to prevent a duplicate print.
        const stale = await invoke(client, edges, previous, data, 'stale-paper')
        assert.equal(stale.reply.result.status, 'rejected')
        assert.equal(stale.reply.result.error.code, 'stale_snapshot')
        assert.deepEqual(stale.requests, [])
        assert.deepEqual(stale.actual, [])
      }
      t.diagnostic(label + ' ' + result.status + ', ' + actual.length + ' key transitions, ' + printed.length + ' new paper bytes')
    }
  })
})

test('the isolated ROM checks digits, left shift, and ALPHA input across steps and prints once', async () => {
  await withHost(setup, async (client, edges) => {
    const before = await observe(client)
    const { permit } = fixture(12)
    const keys = [['one'], ['seven'], ['enter'], ['leftShift'], ['squareRoot'],
      ['alpha'], ['symbolic', 'alpha'], ['squareRoot', 'one'], ['enter']]
    const steps = keys.map(keys => ({ keys }))
    const { reply, frames, actual } = await invoke(client, edges, before, { permit, steps }, 'split')
    assert.equal(reply.result.status, 'completed', JSON.stringify(reply.result.error))
    assert.deepEqual(actual, taps(keys.flat()))
    assert.deepEqual(reply.result.steps.map(s => s.stack.levels.map(l => l.value)), [
      ['73'], ['73'], ['17', '73'], ['17', '73'], ...Array(5).fill(['289', '73']),
    ])
    assert.deepEqual(frames.slice(1).map(f => f.at(-1).modifiers), [0, 0, 0, 1, 0, 4, 4, 0, 0])
    for (const [i, text] of [[1, '1'], [2, '17'], [7, 'P'], [8, 'PR1']]) {
      assert.ok(frames[i].slice(-2).every(f => f.display.text.split('\n').at(-2)?.replace(/◄$/, '') === text))
    }
    const after = await observe(client)
    assert.equal(after.identities.at(-1), before.identities[0])
    assert.deepEqual(rawPaper(after.paper), Buffer.from('289\r\n'))
    assert.equal(reply.lcd.data, after.frame.lcd.data)
  })
})

for (const [scenario, keys] of [['dialog', ['mode']], ['shutdown', ['rightShift', 'on']]]) {
  test('isolated ROM stops after step one on ' + scenario + ' without reusing an old stack', async () => {
    await withHost(setup, async (client, edges) => {
      const before = await observe(client)
      const { reply, actual, requests } = await invoke(client, edges, before, fixture(0), scenario,
        { kind: 'disturb', step: 1, keys })
      assert.deepEqual(requests, [['eight', 'three', 'enter']])
      assert.deepEqual(actual, taps([...requests[0], ...keys]))
      const { result } = reply
      assert.equal(result.executed, 0)
      assert.equal(result.error.inputSent, true)
      assert.equal(result.stack, null)
      assert.equal(result.steps.length, 1)
      assert.equal(result.steps[0].stack, null)
      if (scenario === 'dialog') {
        assert.equal(result.status, 'interrupted')
        assert.equal(result.error.code, 'not_main_stack')
        assert.match(result.display.text, /CALCULATOR MODES/)
        assert.ok(reply.lcd.data)
      } else {
        assert.equal((await client.callTool('get_status', {})).shutdown, true)
        assert.equal(result.status, 'unknown')
        assert.equal(result.error.code, 'device_unavailable')
        assert.equal(reply.lcd, null)
      }
    })
  })
}

test('real lock expiry interrupts a sequence on the isolated ROM before the second key or ENTER can queue', async () => {
  await withHost(setup, async (client, edges) => {
    const before = await observe(client)
    // Expire the host lock between keys. Drop the optional lease duration so the host clock expires before the client timeout.
    const shortLease = {
      listTools: signal => client.listTools(signal),
      async callTool(name, args, signal) {
        if (name === 'lock_input') {
          const { ttlMs, ...lock } = await client.callTool(name, { ttlMs: 3000 }, signal)
          assert.equal(ttlMs, 3000)
          return lock
        }
        return client.callTool(name, name === 'press_keys' ? { ...args, intervalMs: 5000 } : args, signal)
      },
    }
    const { reply, requests, receipts, actual } = await invoke(shortLease, edges, before, fixture(0), 'expires')
    assert.deepEqual(requests, [['eight', 'three', 'enter']])
    assert.deepEqual(receipts, [['eight']])
    assert.deepEqual(actual, taps(['eight']))
    assert.equal(reply.result.status, 'interrupted')
    assert.equal(reply.result.error.code, 'press_cancelled')
    assert.equal(reply.result.error.inputSent, true)
    assert.equal(reply.result.executed, 0)
    assert.equal(reply.result.stack, null)
    const raw = await client.callTool('read_stack_snapshot', {})
    assert.equal(raw.depth, 1)
    assert.match(raw.display.text, /\n8◄?\nF1:/)
    assert.deepEqual(raw.printer, before.paper)
    assert.deepEqual(edgeList(edges), actual)
  })
})
