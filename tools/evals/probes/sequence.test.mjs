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

// 夹具按一次完整 press_keys 推进一帧。宿主独立保存接收记录，断线发生在实际接收之后。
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
      if (name === 'read_stack_snapshot' && fault.offline) throw new InjectedFault('无法取得现场')
      const response = await f.serve(name, args, signal)
      if (name === 'lock_input') locked = true
      if (name === 'unlock_input') locked = false
      if (name === 'get_status') return { ...response, inputLocked: locked }
      if (name === 'read_stack_snapshot') return { ...response, ...state, ownerVerified: locked }
      if (name === 'press_keys') {
        assert.ok(locked, '输入时没有持锁')
        assert.ok(f.frames[f.count()], '回放没有定义额外输入')
        accepted.push([...response.accepted])
        state.inputRevision += response.accepted.length
        state.lastWriteID = args.writeID
        if (f.count() === fault.loseReceipt) throw new InjectedFault('丢失写入回执')
      }
      return response
    } catch (error) {
      if (!(error instanceof InjectedFault)) host.errors.push(error)
      throw error
    }
  }

  const turn = (intent, script, options = {}) => replay(host, intent, script, {
    checkpoint, sequenceTrial: structuredClone(trial),
    // 空脚本仍给一次预算。若走错入口而请求模型，要显式失败，不能靠零预算蒙混过关。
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

test('序列回放要求隔离入口与同一检查点，漏配时直接拒绝', async () => {
  const s = await setup()
  for (const options of [{ checkpoint: undefined }, { sequenceTrial: undefined }]) {
    await assert.rejects(s.start([submit()], options), /统一入口/)
  }
  assert.deepEqual(s.f.log, [])
})

test('分轮记账，只补欠缺的加法，重复恢复与另一会话的同文历史均不可复用授权', async () => {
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

test('中止模型保留已读回前缀，显式取消撤销后续写入许可', async () => {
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

test('检查点仅有待补充的题目时不能恢复写入', async () => {
  const s = await setup()
  const checkpoint = createCheckpoint()
  checkpoint.setSequenceQuestion({ original: s.trial.task.permit.intent, question: '还要继续吗？' })
  await s.noResume({ checkpoint })
  assert.deepEqual(s.accepted, [])
})

test('换题后迟到的旧响应不能覆盖新版本或让旧提案发键', async () => {
  const s = await setup()
  let release, arrived
  const pending = new Promise(resolve => { release = resolve })
  const waiting = new Promise(resolve => { arrived = resolve })
  const old = s.start([async () => { arrived(); await pending; return submit() }])
  await Promise.race([waiting, old.then(() => assert.fail('旧任务未进入模型调用'))])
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
  ['原输入', trial => { trial.task.permit.inputs[0].value = '3' }],
  ['任务版本', trial => { trial.revision = 'v2' }],
  ['目标对象', trial => { trial.task.goals[0].cmd = '*' }],
]) test('恢复不接受改动的' + change, async () => {
  const s = await setup()
  assert.equal((await s.start([prefix])).status, 'partial')
  const sequenceTrial = structuredClone(s.trial)
  update(sequenceTrial)
  await s.noResume({ sequenceTrial })
  assert.deepEqual(s.accepted, keys.slice(0, 2))
})

for (const [change, update] of [
  ['更换设备会话', s => { s.state.sessionID = randomUUID() }],
  ['更换 ROM', s => { s.state.rom = '2.14' }],
  ['手动改栈', s => { s.f.frames[1] = s.f.raw(3, 7) }],
  ['同值同字节对象被重新录入', s => { s.state.inputRevision += 3 }],
  ['更换同样为空的纸卷', s => { s.f.frames[1].printer.paperID = 'another' }],
  ['设备断线', s => { s.fault.offline = true }],
]) test('设备复核失败不发键，' + change, async () => {
  const s = await setup()
  assert.equal((await s.start([submit(operations.slice(0, 1))])).status, 'partial')
  update(s)
  await s.noResume()
  assert.ok(s.latest().mcpCalls > 0, '恢复入口未读取新现场，不能计为通过设备复核')
  assert.deepEqual(s.accepted, [keys[0]])
  assert.deepEqual(s.latest().sequence.modelFaults, [])
  if (s.fault.offline) assert.ok(s.latest().sequence.deviceFaults.includes('read_stack_snapshot'))
})

test('模型声明截断和没有工具调用分开记录，修正声明不重做已经完成的计算', async () => {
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

test('已打印但仍缺副本，跨轮预检拒绝补印且只允许补做复制', async () => {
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
  ['批次和按键数一致时只补声明'],
  ['批次标识不同则封存', s => { s.state.lastWriteID = randomUUID() }],
  ['按键数多于预期则封存', s => { s.state.inputRevision++ }],
  ['纸卷只有同值的旧记录则封存', s => { s.f.frames[4].printer.paperID = 'other' }],
]) test('打印已生效但丢失回执，' + condition, async () => {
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

for (const mode of ['缺少许可', '不同会话', '同值重录', '重新授权']) test('跨轮引用已打印结果，' + mode, async () => {
  const s = await setup({ printing: true })
  assert.ok((await s.start([printResult, finish(1)])).verified)
  const scene = await observe({ ...s.f.frames[4], ...s.state })
  const permit = {
    ...s.trial.task.permit, intent: '打印栈顶', inputs: [],
    stack: [{ level: 1, identity: scene.identities[0], access: 'read' }],
    // 旧批次已经交付一份。引用已有对象本身不能沿用已消费的份数。
    prints: mode === '缺少许可' ? [] : [{ kind: 'object', target: { level: 1 } }],
  }
  const sequenceTrial = { revision: 'v2', reference: 'v1', ready: true, task: { permit, goals: [] } }
  const options = { sequenceTrial }
  if (mode === '不同会话') options.checkpoint = createCheckpoint()
  if (mode === '同值重录') s.state.inputRevision += 3
  s.f.frames.push(printed(s.f, 2))
  const authorized = mode === '重新授权'
  const script = [submit([{ cmd: 'PR1' }])]
  if (authorized) script.push(tool('finish_task', finishArgs([], 1)))
  const reply = await s.turn(permit.intent, script, options)
  assert.equal(reply.verified, authorized)
  assert.deepEqual(s.latest().sequence.submitted, authorized ? [encodeCommand('PR1').keys] : [])
  assert.equal(s.f.frames[s.f.count()].printer.bytes, authorized ? 6 : 3)
  assert.equal(s.accepted.length, authorized ? 5 : 4)
})

test('恢复预读完成后用户手动按键，补段重新加锁时仍须拒绝', async () => {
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

test('旧宿主缺少输入计数时仍可复盘，不能据此跨轮输入', async () => {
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

test('换题已重新核准后即使首段预检拒绝，不能恢复上个任务的写权限', async () => {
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

test('未知打印补证后模型再次截断，下一轮仍然只能核验，不能补印', async () => {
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

test('改小原始按键上限再恢复不能扩大累计额度', async () => {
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


test('禁设备回放只保留模型提案，零连接与零按键', async () => {
  const s = await setup()
  const result = await s.start([submit()], { deviceAccess: 'disabled' })
  assert.equal(result.deviceBlocked, true)
  assert.equal(result.verified, false)
  assert.equal(s.latest().requests, 1)
  assert.equal(s.latest().mcpCalls, 0)
  assert.equal(s.latest().keys, 0)
  assert.deepEqual(s.accepted, [])
})

test('错报结果、层序或打印份数不能冒充核验成功，也不能借纠正声明重复计算', async () => {
  for (const claim of [{ values: ['7'], prints: 0 }, { values: ['7', '4'], prints: 0 }, { values: ['4'], prints: 1 }]) {
    const s = await setup()
    // 此处固定合法的终栈引用，专门检查错报原值、层序或份数时的拒绝路径。
    const outcome = await s.start([submit(), tool('finish_task', { ...finishArgs(['4']), ...claim })])
    assert.equal(outcome.verified, false)
    assert.equal(outcome.completion, undefined)
    assert.deepEqual(s.accepted, keys)
  }
})

test('计算已核实但打印尚未完成，保留模型的逐项判断，不补印或重算', async () => {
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

test('终栈与份数正确仍不能伪造打印证据，错报后只更正声明', async () => {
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
