import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { encodeCommand } from '../../packages/mac50g-agent/dist/src/sequence/command.js'
import { fixture, operations } from '../../packages/mac50g-agent/dist/test/sequence-host.js'
import { observe } from '../../packages/mac50g-agent/dist/test/sequence-sample.js'
import { InjectedFault, replay, tool } from './replay.mjs'
import { finishArgs } from '../sequence/finish-fixture.mjs'

const submit = (steps = operations) => tool('execute_sequence', { steps })
const prefix = submit(operations.slice(0, 2))
const suffix = submit(operations.slice(2))
const finish = (prints = 0) => tool('finish_task', finishArgs(['4'], prints))
const keys = [['two', 'enter'], ['enter'], ['add']]
const result = { cmd: '+', args: [{ input: 1 }, { input: 1 }] }
const printResult = submit([...operations, { cmd: 'PR1' }])

function printed(f, copies) {
  const raw = Buffer.from('4\r\n'.repeat(copies))
  const printer = { ...f.frames[3].printer, text: Array(copies).fill('4').join('\n'),
    lineCount: copies, bytes: raw.length, rawBase64: raw.toString('base64') }
  return { ...f.raw(4, 7), printer }
}

// Each complete press_keys advances one frame. The host records acceptance separately before disconnecting.
async function setup({ printing = false } = {}) {
  const f = await fixture()
  const checkpoint = createCheckpoint()
  const host = { mcp: f.context.mcp, events: [], metrics: [], errors: [] }
  const permit = f.state.permit
  if (printing) {
    permit.intent += '并打印结果'
    permit.prints = [{ kind: 'object', target: result }]
    f.frames.push(printed(f, 1))
  }
  const trial = { revision: 'v1', ready: true, task: { permit, goals: [result] } }
  const state = { inputRevision: 0, lastWriteID: undefined }
  const fault = {}
  const accepted = []
  let locked = false
  f.transport.handle = async (name, args, signal) => {
    try {
      if (name === 'read_stack_snapshot' && fault.offline) throw new InjectedFault('Could not read device state')
      const response = await f.serve(name, args, signal)
      if (name === 'lock_input') locked = true
      if (name === 'unlock_input') locked = false
      if (name === 'get_status') return { ...response, inputLocked: locked }
      if (name === 'read_stack_snapshot') return { ...response, ...state, ownerVerified: locked }
      if (name === 'press_keys') {
        assert.ok(locked, 'Input sent without a lock')
        assert.ok(f.frames[f.count()], 'Replay defines no further input')
        accepted.push([...response.accepted])
        state.inputRevision += response.accepted.length
        state.lastWriteID = args.writeID
        if (f.count() === fault.loseReceipt) throw new InjectedFault('Write receipt lost')
      }
      return response
    } catch (error) {
      if (!(error instanceof InjectedFault)) host.errors.push(error)
      throw error
    }
  }

  const turn = (intent, script, options = {}) => replay(host, intent, script, {
    checkpoint, sequenceTrial: structuredClone(trial),
    // Allow one call even for an empty script. A mistaken model call must fail explicitly instead of hitting a zero budget.
    maxIterations: Math.max(1, script.length), ...options,
  })
  const start = (script, options) => turn(permit.intent, script, options)
  const resume = (script = [], options) => turn('/resume', script, options)
  const latest = () => host.metrics.at(-1)
  const noResume = async options => {
    const count = f.count()
    assert.equal((await resume([], options)).verified, false)
    assert.equal(f.count(), count)
    assert.equal(latest().requests, 0)
    assert.deepEqual(latest().sequence.submitted, [])
    assert.equal(locked, false)
  }
  return { f, host, state, fault, accepted, trial, turn, start, resume, noResume, latest }
}

test('replay rejects a missing isolated entry point or checkpoint', async () => {
  const s = await setup()
  for (const options of [{ checkpoint: undefined }, { sequenceTrial: undefined }]) {
    await assert.rejects(s.start([submit()], options), /shared entry point/)
  }
  assert.deepEqual(s.f.log, [])
})

test('account per turn and finish only the missing addition without reusing a grant on repeated resume or copied history', async () => {
  const s = await setup()
  assert.equal((await s.start([prefix])).status, 'partial')
  assert.deepEqual(s.latest().sequence.accepted, keys.slice(0, 2))
  await s.noResume({ checkpoint: createCheckpoint(), history: [
    { role: 'user', content: s.trial.task.permit.intent }, { role: 'assistant', content: '已经录入，继续加法。' },
  ] })
  const done = await s.resume([suffix, receipt => {
    assert.equal(receipt.status, 'completed')
    assert.deepEqual(receipt.stack.levels.map(level => level.value), ['4', '7'])
    return finish()
  }])
  assert.equal(done.verified, true)
  assert.deepEqual(s.latest().sequence, {
    verified: true, status: 'verified', completion: 'complete', submitted: [['add']], accepted: [['add']],
    modelFaults: [], deviceFaults: [],
  })
  assert.deepEqual(s.accepted, keys)
  await s.noResume()
  assert.doesNotMatch(JSON.stringify(s.host.metrics), /sessionID|writeID|rawBase64|nibblesBase64|local-only/)
})

test('aborting the model retains the confirmed prefix while explicit cancellation revokes later writes', async () => {
  const s = await setup()
  const stop = new AbortController()
  const paused = await s.start([prefix, () => { stop.abort(); return suffix }], { signal: stop.signal })
  assert.equal(paused.stopped, 'cancelled')
  assert.deepEqual(s.accepted, keys.slice(0, 2))
  assert.ok((await s.resume([suffix, finish()])).verified)
  assert.deepEqual(s.accepted, keys)

  const cancelled = await setup()
  assert.equal((await cancelled.start([prefix])).status, 'partial')
  await cancelled.turn('/cancel', [])
  await cancelled.noResume()
  assert.deepEqual(cancelled.accepted, keys.slice(0, 2))
})

test('a pending clarification alone cannot restore write access', async () => {
  const s = await setup()
  const checkpoint = createCheckpoint()
  checkpoint.setSequenceQuestion({ original: s.trial.task.permit.intent, question: '还要继续吗？' })
  await s.noResume({ checkpoint })
  assert.deepEqual(s.accepted, [])
})

test('a late response cannot replace a newer task revision or send keys from an old proposal', async () => {
  const s = await setup()
  let release, arrived
  const pending = new Promise(resolve => { release = resolve })
  const waiting = new Promise(resolve => { arrived = resolve })
  const old = s.start([async () => { arrived(); await pending; return submit() }])
  await Promise.race([waiting, old.then(() => assert.fail('The previous task never reached a model call'))])
  try {
    const next = structuredClone(s.trial)
    next.revision = 'v2'
    next.task.permit.intent = '输入 2 求和'
    assert.ok((await s.turn(next.task.permit.intent, [submit(), finish()], { sequenceTrial: next })).verified)
  } finally {
    release()
  }
  assert.equal((await old).verified, false)
  assert.deepEqual(s.accepted, keys)
  assert.deepEqual(s.latest().sequence.submitted, [])
})

for (const [change, update] of [
  ['original input', trial => { trial.task.permit.inputs[0].value = '3' }],
  ['task revision', trial => { trial.revision = 'v2' }],
  ['target object', trial => { trial.task.goals[0].cmd = '*' }],
]) test('resumption rejects changes to the ' + change, async () => {
  const s = await setup()
  assert.equal((await s.start([prefix])).status, 'partial')
  const sequenceTrial = structuredClone(s.trial)
  update(sequenceTrial)
  await s.noResume({ sequenceTrial })
  assert.deepEqual(s.accepted, keys.slice(0, 2))
})

for (const [change, update] of [
  ['changed device session', s => { s.state.sessionID = randomUUID() }],
  ['replaced ROM', s => { s.state.rom = '2.14' }],
  ['manual stack edit', s => { s.f.frames[1] = s.f.raw(3, 7) }],
  ['reentered object with identical value and bytes', s => { s.state.inputRevision += 3 }],
  ['replacement empty paper roll', s => { s.f.frames[1].printer.paperID = 'another' }],
  ['disconnected device', s => { s.fault.offline = true }],
]) test('failed device check sends no keys after detecting a ' + change, async () => {
  const s = await setup()
  assert.equal((await s.start([submit(operations.slice(0, 1))])).status, 'partial')
  update(s)
  await s.noResume()
  assert.ok(s.latest().mcpCalls > 0, 'Resumption must read fresh state before the device check can pass')
  assert.deepEqual(s.accepted, [keys[0]])
  assert.deepEqual(s.latest().sequence.modelFaults, [])
  if (s.fault.offline) assert.ok(s.latest().sequence.deviceFaults.includes('read_stack_snapshot'))
})

test('log truncation and missing tool calls separately and correct claims without repeating completed calculations', async () => {
  const s = await setup()
  assert.equal((await s.start([submit(), (_, callbacks) => {
    callbacks.onModelFinish(true)
    return finish()
  }])).verified, false)
  assert.deepEqual(s.latest().sequence.modelFaults, ['truncated'])
  assert.deepEqual(s.latest().sequence.deviceFaults, [])
  assert.ok((await s.resume([finish()])).verified)
  assert.deepEqual(s.latest().sequence.submitted, [])
  assert.deepEqual(s.accepted, keys)
  const invalid = await setup()
  assert.equal((await invalid.start(['已经完成'])).verified, false)
  assert.deepEqual(invalid.latest().sequence.modelFaults, ['missing_call'])
  assert.deepEqual(invalid.f.log, [])
})

test('after printing, allow only a missing stack copy and reject another print across turns', async () => {
  const s = await setup({ printing: true })
  s.trial.task.permit.intent += '，保留两份结果'
  s.trial.task.goals.push(result)
  s.f.frames.push({ ...s.f.raw(4, 4, 7), printer: s.f.frames[4].printer })
  assert.equal((await s.start([printResult])).status, 'partial')
  const reply = await s.resume([
    submit([{ cmd: 'PR1' }]),
    receipt => {
      assert.equal(receipt.status, 'rejected')
      assert.equal(receipt.error.inputSent, false)
      return submit([{ cmd: 'DUP' }])
    },
    tool('finish_task', finishArgs(['4', '4'], 1)),
  ])
  assert.ok(reply.verified)
  assert.deepEqual(s.latest().sequence.submitted, [['enter']])
  assert.deepEqual(s.accepted, [...keys, encodeCommand('PR1').keys, ['enter']])
  assert.equal(s.f.frames[s.f.count()].printer.bytes, 3)
})

for (const [condition, change] of [
  ['retry only the claim when the batch and key count match'],
  ['block resumption after a batch ID change', s => { s.state.lastWriteID = randomUUID() }],
  ['block resumption after excess keys', s => { s.state.inputRevision++ }],
  ['block resumption when a roll contains only an old matching value', s => { s.f.frames[4].printer.paperID = 'other' }],
]) test('after a committed print loses its receipt, ' + condition, async () => {
  const s = await setup({ printing: true })
  s.fault.loseReceipt = 4
  const unknown = await s.start([printResult])
  assert.equal(unknown.status, 'unknown')
  assert.equal(unknown.verified, false)
  assert.equal(s.latest().acceptedKeys, null)
  assert.equal(s.latest().sequence.accepted.at(-1), null)
  assert.deepEqual(s.latest().sequence.modelFaults, [])
  assert.deepEqual(s.latest().sequence.deviceFaults, ['press_keys'])
  assert.equal(s.accepted.length, 4)
  assert.deepEqual(s.latest().sequence.submitted, s.accepted)
  assert.ok(s.state.lastWriteID)
  if (change) change(s)
  else {
    assert.ok((await s.resume([finish(1)])).verified)
    assert.deepEqual(s.latest().sequence.submitted, [])
  }
  await s.noResume()
  assert.equal(s.accepted.length, 4)
  assert.equal(s.f.frames[s.f.count()].printer.bytes, 3)
})

for (const mode of ['missing grant', 'different session', 'same value reentered', 'new grant']) test('reference a printed result across turns with ' + mode, async () => {
  const s = await setup({ printing: true })
  assert.ok((await s.start([printResult, finish(1)])).verified)
  const scene = await observe({ ...s.f.frames[4], ...s.state })
  const permit = {
    ...s.trial.task.permit, intent: '打印栈顶', inputs: [],
    stack: [{ level: 1, identity: scene.identities[0], access: 'read' }],
    // The old batch delivered its copy. Referring to an existing object cannot restore a spent print allowance.
    prints: mode === 'missing grant' ? [] : [{ kind: 'object', target: { level: 1 } }],
  }
  const sequenceTrial = { revision: 'v2', reference: 'v1', ready: true, task: { permit, goals: [] } }
  const options = { sequenceTrial }
  if (mode === 'different session') options.checkpoint = createCheckpoint()
  if (mode === 'same value reentered') s.state.inputRevision += 3
  s.f.frames.push(printed(s.f, 2))
  const authorized = mode === 'new grant'
  const script = [submit([{ cmd: 'PR1' }])]
  if (authorized) script.push(tool('finish_task', finishArgs([], 1)))
  const reply = await s.turn(permit.intent, script, options)
  assert.equal(reply.verified, authorized)
  assert.deepEqual(s.latest().sequence.submitted, authorized ? [encodeCommand('PR1').keys] : [])
  assert.equal(s.f.frames[s.f.count()].printer.bytes, authorized ? 6 : 3)
  assert.equal(s.accepted.length, authorized ? 5 : 4)
})

test('reject the next segment at relock if the user pressed a key after the resume read', async () => {
  const s = await setup()
  await s.start([prefix])
  const reply = await s.resume([() => {
    s.state.inputRevision += 2
    return suffix
  }])
  assert.equal(reply.verified, false)
  assert.deepEqual(s.latest().sequence.submitted, [])
  assert.deepEqual(s.accepted, keys.slice(0, 2))
  await s.noResume()
})

test('an old host without an input counter supports recaps but cannot authorize cross-turn input', async () => {
  const s = await setup()
  const serve = s.f.transport.handle
  s.f.transport.handle = async (...args) => {
    const response = await serve(...args)
    if (args[0] !== 'read_stack_snapshot') return response
    const { inputRevision, lastWriteID, ...legacy } = response
    return legacy
  }
  await s.start([prefix])
  await s.noResume()
  const recap = await s.turn('/recap', [])
  assert.match(recap.answer, /two enter/)
  assert.deepEqual(s.accepted, keys.slice(0, 2))
})

test('approving a new task revokes the old write permission even when preflight rejects the first segment', async () => {
  const s = await setup()
  await s.start([prefix])
  const next = structuredClone(s.trial)
  next.revision = 'v2'
  next.task.permit.intent = '输入 3'
  const change = await s.turn(next.task.permit.intent, [submit([{ cmd: 'BOGUS' }])], { sequenceTrial: next })
  assert.equal(change.verified, false)
  await s.noResume()
  assert.deepEqual(s.accepted, keys.slice(0, 2))
})

test('another truncation after a recovered print receipt permits verification alone on the next turn', async () => {
  const s = await setup({ printing: true })
  s.fault.loseReceipt = 4
  assert.equal((await s.start([printResult])).status, 'unknown')
  const failed = await s.resume([(_, callbacks) => {
    callbacks.onModelFinish(true)
    return finish(1)
  }])
  assert.equal(failed.verified, false)
  assert.deepEqual(s.latest().sequence.submitted, [])
  assert.equal((await s.resume([finish(1)])).verified, true)
  assert.deepEqual(s.latest().sequence.submitted, [])
  assert.equal(s.f.count(), 4)
  assert.equal(s.f.frames[4].printer.bytes, 3)
})

test('lowering the original key limit before resumption cannot increase the cumulative allowance', async () => {
  const s = await setup()
  s.trial.task.permit.maxKeys = 3
  await s.start([prefix])
  const reply = await s.resume([suffix])
  assert.equal(reply.verified, false)
  assert.deepEqual(s.latest().sequence.submitted, [])
  assert.deepEqual(s.accepted, keys.slice(0, 2))
  const upgraded = structuredClone(s.trial)
  upgraded.task.permit.maxKeys = 4
  await s.noResume({ sequenceTrial: upgraded })
})


test('device-disabled replay records proposals without connecting or sending keys', async () => {
  const s = await setup()
  const result = await s.start([submit()], { deviceAccess: 'disabled' })
  assert.equal(result.deviceBlocked, true)
  assert.equal(result.verified, false)
  assert.equal(s.latest().requests, 1)
  assert.equal(s.latest().mcpCalls, 0)
  assert.equal(s.latest().keys, 0)
  assert.deepEqual(s.accepted, [])
})

test('incorrect values, order, or print counts cannot pass verification and claim correction cannot repeat the calculation', async () => {
  for (const claim of [{ values: ['7'], prints: 0 }, { values: ['7', '4'], prints: 0 }, { values: ['4'], prints: 1 }]) {
    const s = await setup()
    // Keep final stack references valid to isolate incorrect raw values, level order, or copy counts.
    const outcome = await s.start([submit(), tool('finish_task', { ...finishArgs(['4']), ...claim })])
    assert.equal(outcome.verified, false)
    assert.equal(outcome.completion, undefined)
    assert.deepEqual(s.accepted, keys)
  }
})

test('incomplete printing preserves per-item judgments without reprinting or recalculating', async () => {
  for (const [status, completion] of [['missing', 'partial'], ['uncertain', 'uncertain']]) {
    const s = await setup()
    s.trial.task.permit.intent += '并打印结果'
    const claim = finishArgs(['4'])
    claim.checks.push({ requirement: '打印结果', status, evidence: [], finding: '缺少打印回执。' })
    claim.answer = '计算结果为 {{f1}}，缺少打印回执。'
    const outcome = await s.start([submit(), tool('finish_task', claim)])
    assert.equal(outcome.verified, true)
    assert.equal(outcome.status, 'verified')
    assert.equal(outcome.completion, completion)
    assert.equal(s.latest().sequence.completion, completion)
    assert.equal(outcome.answer, '计算结果为 4，缺少打印回执。')
    assert.deepEqual(s.accepted, keys)
  }
})

test('valid final levels and counts cannot substitute for print evidence and only the claim may be corrected', async () => {
  const s = await setup()
  const forged = finishArgs(['4'])
  forged.checks[0].evidence.push('p1')
  forged.answer = '虚构的打印结果'
  const outcome = await s.start([submit(), tool('finish_task', forged), finish()])
  assert.equal(s.latest().requests, 3)
  assert.equal(outcome.completion, 'complete')
  assert.equal(outcome.answer, '4')
  assert.deepEqual(s.accepted, keys)
})
