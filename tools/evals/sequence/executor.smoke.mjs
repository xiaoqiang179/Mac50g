// 正式序列工具负责锁、发键和读回。测试侧只建场、观察 MCP 和 worker 边沿，并在两题间还原栈。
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
      // 只能丢弃新增的层。每次确认还原，再独立取得下一题的基线，纸带和随机状态跨题保留。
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

// 在工具层下方旁录原始快照。测试不向执行器补充读回，凭据只做相等性比较，不能进入失败报告。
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
          // 模拟请求在传输途中乱序，直到宿主确认取消才投递。不能沿用已中止的信号让 SDK 代为拦截。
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
        throw Error('隔离实验截留请求并丢弃回执')
      }
      const actual = kind === 'partial' ? { ...args, keys: args.keys.slice(0, 1) } : args
      const receipt = await client.callTool(name, actual, signal)
      receipts.push(receipt.accepted)
      if (kind) {
        // 入队回执可能早于最后一键释放。先在当前持锁连接旁路核实作用已落地，再丢弃回执。
        const settled = await read({ callTool: (method, params, stop) => client.callTool(method,
          method === 'read_stack_snapshot' ? { ...params, token } : params, stop) })
        injected = !settled.issue && settled.device?.sessionID === before.device.sessionID
        if (kind === 'disturb') {
          // 故障夹具在首步后额外注入真实按键。回放断言把它与被测工具的请求分开核算。
          const extra = await client.callTool(name, { ...args, keys: fault.keys, intervalMs: 300 })
          injected &&= !extra.cancelled && extra.accepted.join() === fault.keys.join()
          await delay(300)
        }
        if (kind === 'lost') throw Error('隔离实验丢弃按键回执')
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
    mcp, keys: [], vision: true, settleMs: 0, sequence, signal: controller.signal,
  })
  assert.deepEqual(executor.tools.map(t => t.name), ['execute_sequence'])
  const input = { steps: data.steps }
  const call = { id, name: 'execute_sequence', arguments: input }
  try {
    const reply = await executor.execute(call)
    assert.ok(!token || !JSON.stringify(reply).includes(token), id + ' 工具回执含令牌')
    sequenceRecordSchema.parse({ input, reply })
    if (fault?.kind === 'lost') {
      // 同一授权换调用编号重交依然不能重放。下面还会逐键核对 worker 实际上收到的内容。
      const retry = await executor.execute({ ...call, id: id + '-retry' })
      assert.equal(retry.result.status, 'rejected', id)
      assert.equal(retry.result.error.inputSent, false, id)
    }
    if (fault?.step) assert.equal(injected, true, id + ' 未能完成故障注入')
    if (fault?.kind === 'takeover') {
      const next = await read(successor.tools)
      assert.equal(next.device?.ownerVerified, true, id + ' 旧任务释放了新锁')
      assert.equal(next.stack.levels[0].value, '83')
    }
    assert.equal(badOwner, false, id + ' 会话归属不符')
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
  assert.ok(samples.length >= 2, label + ' 缺少双读')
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
  // 这 16 题只打印整数及整数矩阵，独立构造每一份 PR1 的完整字节，不使用生产纸带核验器。
  if (level.type === 'integer') return Buffer.from(level.value + '\r\n')
  assert.equal(level.type, 'matrix')
  const rows = matrix(level.value).map(row => '[ ' + row.join(' ') + ' ]')
  return Buffer.from('[' + rows.join('\r\n ') + ']\r\n')
}

test('隔离 ROM 正式执行器逐题核对 16 题的锁、实际边沿、每步全部对象、纸带和最终 LCD', async t => {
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
        const label = task.id + ' 第 ' + step.step + ' 步'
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
    t.diagnostic('16 题 ' + steps + ' 步，' + layers + ' 层，' + prints + ' 次打印，纸带 ' +
      before.paper.bytes + ' 字节，题内 ' + keys + ' 键，' + keys * 2 + ' 个按下及释放边沿')
  })
})

test('隔离 ROM 拒绝取消后乱序迟到的同锁按键，仍可只读核实并解锁', async () => {
  await withHost(setup, async (client, edges) => {
    const before = await observe(client)
    const data = fixture(0)
    const first = fixturePlan(data, before)[0]
    for (const abort of [false, true]) {
      const label = abort ? '主动取消' : '回执丢失'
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
      // 另起一次锁，确认旧请求没有在解锁后才落到 worker 上。
      assert.deepEqual(await observe(client), before, label)
      assert.deepEqual(edgeList(edges), [], label)
    }
  })
})

test('隔离 ROM 故障注入逐键核对拒绝、丢回执、部分接收、取消和换锁后的真实现场', async t => {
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
      { kind: 'lost', index: 13, step: 2 }, // RANM 后仍有 DET、PR1，禁止补发和继续。
      { kind: 'lost', index: 12, step: 4 }, // 第一次 PR1 后仍有第二次打印计划。
      { kind: 'abort', index: 0, step: 1 },
      { kind: 'takeover', index: 0, step: 1 },
      { kind: 'partial', index: 0, step: 2 },
    ]) {
      const data = fixture(fault.index)
      const label = cases[fault.index].id + '-' + fault.kind
      if (fault.kind === 'partial') {
        // SQ 只接收左移，保留真实中断现场。把此项放在末尾，不用恢复键消除修饰状态。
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
        t.diagnostic(label + ' 部分接收，保留左移，' + actual.length + ' 个边沿')
        continue
      }
      const previous = before
      before = await observe(client, true)
      assert.equal(before.identities[0], anchor, label)
      if (printed) {
        // 栈还原后仍有新纸带。重新申请授权也必须核对基线，不能用打印前的旧现场再印一次。
        const stale = await invoke(client, edges, previous, data, 'stale-paper')
        assert.equal(stale.reply.result.status, 'rejected')
        assert.equal(stale.reply.result.error.code, 'stale_snapshot')
        assert.deepEqual(stale.requests, [])
        assert.deepEqual(stale.actual, [])
      }
      t.diagnostic(label + ' ' + result.status + '，' + actual.length + ' 个边沿，新增纸带 ' + printed.length + ' 字节')
    }
  })
})

test('隔离 ROM 核对跨步输入的数字、左移及 ALPHA 草稿，打印一次', async () => {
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

for (const [scenario, keys] of [['弹窗', ['mode']], ['关机', ['rightShift', 'on']]]) {
  test('隔离 ROM 首步后' + scenario + '，停止余键且不冒用旧栈', async () => {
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
      if (scenario === '弹窗') {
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

test('隔离 ROM 真实锁过期打断同一步内的连按，第二键和 ENTER 均未入队', async () => {
  await withHost(setup, async (client, edges) => {
    const before = await observe(client)
    // 宿主在键间隔内到期。故意丢弃回执的可选时长，让宿主自己的时钟先于客户端超时。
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
