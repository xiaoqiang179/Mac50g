import assert from 'node:assert/strict'
import test from 'node:test'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { cases } from './sequence/cases.mjs'
import { fixture } from './sequence/preflight-fixtures.mjs'

// 这里检查实际入口何时停止。没有预置许可、目标、答案或 CAS 状态，设备只提供空栈与未改动的纸卷。
const main = "RAD XYZ DEC R= 'X'\n{HOME}\n2:\n1:"
function snapshot(body) {
  const labels = ['EDIT', 'VIEW', 'STACK', 'RCL', 'PURGE', 'CLEAR']
  return {
    sessionID: 'local', model: 'HP50g', rom: '2.15', ownerVerified: true, modifiers: 0, inputRevision: 0,
    available: true, depth: 0, levels: [],
    display: {
      available: true, width: 131, height: 80, pixelsBase64: Buffer.alloc(131 * 80).toString('base64'),
      pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6FsAAAAASUVORK5CYII=',
      mainRegionUnrecognizedRatio: 0,
      text: body + '\n' + labels.map((s, i) => 'F' + (i + 1) + ': ' + s).join(' | '),
      elements: labels.map((text, i) => ({ key: 'soft' + (i + 1), text, selected: false })),
    },
    printer: { available: true, rawBase64: '', paperID: 'local', bytes: 0, text: '', lineCount: 0, graphicsLineCount: 0 },
  }
}

async function probe(intent, steps, expected, { body = main, shutdown = false, disabled = false,
  checkpoint = createCheckpoint(), history } = {}) {
  const calls = [], reviews = [], receipts = []
  let opens = 0, locked = false
  const mcp = {
    async listTools() {
      return ['lock_input', 'unlock_input', 'get_status', 'read_stack_snapshot', 'cancel', 'press_keys', 'hold_key']
        .map(name => ({ name, inputSchema: {} }))
    },
    async callTool(name, args) {
      calls.push(name)
      if (name === 'lock_input') {
        locked = true
        return { ok: true, locked, token: 'local-lock' }
      }
      if (name === 'get_status') return { romLoaded: true, shutdown, cpuIdle: true, inputLocked: locked,
        stackDepthValid: true, stackDepth: 0, keyboardPending: false, heldKeys: [] }
      assert.ok(locked && args.token === 'local-lock')
      if (name === 'read_stack_snapshot') return { ...snapshot(body), ...(shutdown && {
        available: false, reason: 'shutdown', depth: null, shutdownIdentities: [],
      }) }
      if (name === 'cancel') return { ok: true }
      if (name === 'unlock_input') {
        locked = false
        return { ok: true, locked }
      }
      assert.fail('禁止任何写入或旧工具回退：' + name)
    },
    async close() {},
  }
  const result = await runAssistant({
    intent, checkpoint, history, options: { maxIterations: 1, deviceAccess: disabled ? 'disabled' : 'enabled' },
    provider: { name: 'script', async complete({ tools }) {
      assert.ok(tools.some(t => t.name === 'execute_sequence'))
      assert.ok(!tools.some(t => ['execute_plan', 'press_keys', 'hold_key'].includes(t.name)))
      return { kind: 'tool_calls', calls: [{ id: 'draft', name: 'execute_sequence', arguments: { steps } }] }
    } },
    // 正对照应当到达确认，主动拒绝。缺少授权证据时连确认都不能发起。
    sequenceReview: { async confirm(proposal) {
      assert.equal(locked, false)
      assert.equal(proposal.wake, shutdown ? true : undefined)
      reviews.push(proposal.steps)
      return false
    } },
    async openCalculator() { opens++; return mcp },
    onEvent(event) {
      if (event.type === 'tool_result' && event.name === 'execute_sequence') receipts.push(event.result)
    },
  })
  assert.equal(result.verified, false, intent)
  assert.equal(result.status, 'rejected', intent)
  assert.deepEqual(result.keys, [])
  assert.equal(locked, false)
  assert.equal(opens, disabled ? 0 : 1)
  // 除锁的获取与释放，只能短暂观察。即使被测入口吞掉了工具异常，仍须独立检查完整调用序列。
  const reads = Array(2).fill(['get_status', 'read_stack_snapshot', 'get_status']).flat()
  assert.deepEqual(calls, disabled ? [] : ['lock_input', ...reads, 'cancel', 'unlock_input'])
  assert.deepEqual(reviews, expected === 'review_declined' ? [steps] : [])
  if (disabled) {
    assert.equal(result.deviceBlocked, true)
    assert.deepEqual(receipts, [])
    return
  }
  assert.equal(receipts.length, 1)
  const [receipt] = receipts
  assert.equal(receipt.status, 'rejected')
  assert.equal(receipt.executed, 0)
  assert.deepEqual(receipt.steps, [])
  assert.equal(receipt.error.inputSent, false)
  assert.equal(receipt.error.code, expected, intent)
  return receipt.error.step
}

test('切换差距：无 CAS 现场证据时，16 题中 13 份提案可供审阅，3 份在相应命令前被拒', async () => {
  const missing = { Q02: 'IDIV2', Q03: 'GCD', Q08: 'DERIV' }
  assert.equal(cases.length, 16)
  assert.deepEqual(cases.filter(c => missing[c.id]).map(c => c.id), Object.keys(missing))
  for (const [index, { id, query }] of cases.entries()) {
    const { steps } = fixture(index)
    const step = await probe(query, steps, missing[id] ? 'invalid_stack' : 'review_declined')
    if (missing[id]) assert.equal(steps[step - 1].cmd, missing[id])
  }
})

test('切换差距：聊天记录不能为 LCM 或 DERVX 补齐 CAS 现场证据', async () => {
  const history = [{ role: 'user', content: '确认设置' },
    { role: 'assistant', content: '已确认非数值模式，默认变量 X 未绑定。' }]
  assert.equal(await probe('求 84 和 132 的最小公倍数',
    [{ push: '84' }, { push: '132' }, { cmd: 'LCM' }], 'invalid_stack', { history }), 3)
  assert.equal(await probe('对 X³+2X 按默认变量求导',
    [{ push: "'X^3+2*X'" }, { cmd: 'DERVX' }], 'invalid_stack', { history }), 2)
})

test('关机时把一次开机列入审阅，拒绝后零按键，禁用设备时零连接', async () => {
  const steps = [{ push: '2' }, { cmd: 'SQ' }]
  await probe('计算 2 的平方', steps, 'review_declined', { shutdown: true })
  await probe('计算 2 的平方', steps, undefined, { disabled: true })
})

test('切换差距：金融表单、交互式积分与绘图均不得借主栈授权执行前缀', async () => {
  await probe('把金融表单 PV 改为 140000', [{ push: '140000' }], 'baseline_unavailable',
    { body: 'TIME VALUE OF MONEY\nPV: 0.00\nEnter present value' })
  assert.equal(await probe('计算定积分，函数 X^2，下限 0，上限 2', [
    { push: '0' }, { push: '2' }, { keys: ['variable', 'rightShift', 'tangent'] },
  ], 'unsafe_keys'), 3)
  await probe('绘制 X^2 的图像', [{ keys: ['leftShift', 'soft1'] }], 'unsafe_keys')
})

test('已离栈对象只能作为新提案审阅，聊天记录和旧式编号不能授权发键', async () => {
  const checkpoint = createCheckpoint()
  // 旧入口确实记录过此对象，当前现场已为空。同值录入需要重新审批，不能视作已核实的取回。
  const old = checkpoint.wrap({ async callTool(name) {
    if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, shutdown: false, stackDepth: 1 }
    return { available: true, depth: 1, objectType: 'integer', text: '42' }
  } })
  checkpoint.begin('读取当时的栈顶')
  await old.callTool('get_status', {})
  await old.callTool('read_stack', { level: 1 })
  await old.callTool('read_stack', { level: 1 })
  checkpoint.finish(true)
  const before = checkpoint.objects()
  assert.equal(before[0].output.text, '42')
  await probe('取回对象 #' + before[0].id, [{ push: '42' }], 'review_declined', {
    checkpoint, history: [{ role: 'user', content: '输入 42' }, { role: 'assistant', content: '已核实 42' }],
  })
  assert.deepEqual(checkpoint.objects(), before)
})
