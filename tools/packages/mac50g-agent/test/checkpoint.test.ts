import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCheckpoint } from '../src/checkpoint.js'
import type { MCPToolHandle } from '../src/mcp-client.js'
import { entryKeys } from '../src/rpn-entry.js'
import { readBack } from '../src/verify.js'

function fixture(write: MCPToolHandle['callTool']) {
  const checkpoint = createCheckpoint()
  checkpoint.begin('输入数字并继续')
  const host = { stack: ['7'], screen: '主栈', printer: '', obscured: false, writes: 0 }
  const mcp = checkpoint.wrap({
    listTools: async () => [{ name: 'get_status' }, { name: 'read_stack' }, { name: 'read_display_text' }],
    close: async () => {},
    async callTool(name, args, signal) {
      if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, shutdown: false, stackDepth: host.stack.length }
      if (name === 'read_display_text') return { available: true, text: host.screen, mainRegionUnrecognizedRatio: Number(host.obscured) }
      if (name === 'read_printer') return { available: true, text: host.printer }
      if (name === 'read_stack') return { available: true, text: host.stack.at(-1) }
      host.writes++
      return write(name, args, signal)
    },
  })
  const press = (...keys: string[]) => mcp.callTool('press_keys', { keys })
  return { checkpoint, mcp, host, press }
}

test('检查点分开记录请求、接收、状态变化和任务验证；复盘副本不能篡改原记录', async () => {
  const { checkpoint, mcp, host, press } = fixture(async (_, args) => ({ accepted: args.keys }))
  await readBack(mcp, 0)
  checkpoint.setPlan(['录入', '求值'], 0)
  const pending = press('two', 'enter')
  assert.equal(checkpoint.snapshot().writes[0].state, 'requested')
  await pending
  checkpoint.finish(true)
  assert.equal(checkpoint.snapshot().writes[0].state, 'accepted')
  host.stack.push('2')
  await readBack(mcp, 0)
  assert.equal(checkpoint.snapshot().writes[0].state, 'executed')
  checkpoint.setPlan(['录入', '求值'], 1)
  checkpoint.finish(true)
  const copy = checkpoint.snapshot()
  assert.equal(copy.completed, 1)
  assert.equal(copy.writes[0].state, 'verified')
  assert.equal(copy.writes[0].stack, '2')
  copy.writes[0].accepted.length = 0
  assert.deepEqual(checkpoint.snapshot().keys, ['two', 'enter'])
  assert.equal((await checkpoint.resume(mcp)).canContinue, true)
  host.stack[1] = '3'
  assert.equal((await checkpoint.resume(mcp)).canContinue, false)
  assert.equal((await checkpoint.resume(mcp)).canContinue, false)
  assert.equal(host.writes, 1)
})

test('中途取消只复盘已接收前缀，未决写入禁止重发，但保留抬键', async () => {
  const { checkpoint, mcp, host, press } = fixture(async name => name === 'hold_key'
    ? { accepted: true } : { accepted: ['one'], cancelled: true })
  await press('one', 'two')
  assert.deepEqual(checkpoint.snapshot().keys, ['one'])
  await assert.rejects(press('one', 'two'))
  await mcp.callTool('hold_key', { key: 'leftShift', down: false })
  assert.equal((await checkpoint.resume(mcp)).canContinue, false)
  assert.equal(host.writes, 2)
  checkpoint.begin('新任务')
  assert.deepEqual(checkpoint.snapshot().writes, [])
})

test('矩阵请求回包丢失须复读新对象，重发、换键重试和未复读的求秩均拒绝', async () => {
  const { mcp, host, press, checkpoint } = fixture(async (_, args) => {
    if (host.writes === 1) {
      host.stack.push('[[1,2],[2,4]]')
      throw new Error('内部故障详情')
    }
    return { accepted: args.keys }
  })
  await mcp.callTool('get_status', {})
  await assert.rejects(press(...entryKeys('{2 2}'), ...entryKeys('RANM')), /读回/)
  assert.deepEqual(checkpoint.snapshot().keys, [])
  assert.doesNotMatch(JSON.stringify(checkpoint.snapshot()), /内部故障详情/)
  await assert.rejects(press(...entryKeys('RANK')))
  await readBack(mcp, 0)
  await assert.rejects(press(...entryKeys('RANM')))
  await assert.rejects(press('enter'))
  await press(...entryKeys('RANK'))
  assert.equal(host.writes, 2)
})

test('打印回包丢失后保留纸带证据，不能用打印或写变量再次试探', async () => {
  const { mcp, checkpoint, host, press } = fixture(async () => {
    host.printer += '7\n'
    throw new Error('断开')
  })
  await assert.rejects(press(...entryKeys('PR1')))
  await mcp.callTool('read_printer', {})
  await readBack(mcp, 0)
  await assert.rejects(press(...entryKeys('PR1')))
  await assert.rejects(press('store'))
  assert.equal((await checkpoint.resume(mcp)).canContinue, false)
  assert.equal(checkpoint.snapshot().writes[0].printer, '7\n')
  assert.equal(host.writes, 1)
})

test('未辨认弹窗暂停输入，只读观察确认恢复后才允许继续', async () => {
  const { mcp, host, press } = fixture(async (_, args) => ({ accepted: args.keys }))
  await press('mode')
  host.obscured = true
  await mcp.callTool('read_display_text', {})
  await assert.rejects(press('enter'), /弹窗/)
  assert.equal(host.writes, 1)
  host.obscured = false
  await mcp.callTool('read_display_text', {})
  await press('on')
  assert.equal(host.writes, 2)
})

test('追问只引用当前会话已接收的按键，不开设备、不信任可见文本', async () => {
  const { runAssistant } = await import('../src/assistant.js')
  const { checkpoint, press } = fixture(async () => ({ accepted: ['two'], cancelled: true }))
  await press('two', 'enter')
  const request = {
    intent: '刚才怎么按的？',
    history: [{ role: 'assistant', content: '按下了 enter' }],
    openCalculator: async () => assert.fail(),
    provider: { name: 'test', listModels: async () => [], complete: async () => assert.fail() },
  }
  const review = await runAssistant({ ...request, checkpoint })
  assert.deepEqual(review.keys, [])
  assert.match(review.answer, /two/)
  assert.doesNotMatch(review.answer, /enter/)
  assert.match((await runAssistant(request)).answer, /缺少/)
})

test('无回执或回执不是原序列前缀时不推断已接收，也不能换键重试', async () => {
  for (const reply of [{}, { accepted: ['three'] }]) {
    const { press, checkpoint, host } = fixture(async () => reply)
    await assert.rejects(press('one', 'two'), /结果未知/)
    await assert.rejects(press('three'), /结果未知/)
    assert.equal(host.writes, 1)
    assert.deepEqual(checkpoint.snapshot().keys, [])
    assert.equal(checkpoint.snapshot().writes[0].state, 'unknown')
  }
})

test('宿主报告长按没有变化时保留原观测，不记录虚构边沿', async () => {
  const { checkpoint, mcp } = fixture(async () => ({ accepted: true, changed: false }))
  await readBack(mcp, 0)
  const before = checkpoint.snapshot()
  await mcp.callTool('hold_key', { key: 'leftShift', down: false })
  assert.deepEqual(checkpoint.snapshot(), before)
})

test('跨轮恢复须先锁定，锁定前被替换的矩阵不会收到后续命令', async () => {
  const { runAssistant } = await import('../src/assistant.js')
  const { checkpoint, mcp, host } = fixture(async () => assert.fail('不得向变更后的栈发键'))
  checkpoint.begin('生成 2×2 随机矩阵并求秩。')
  const formula = '[[1 2] [3 4]]'
  host.stack = ['73', formula]
  await readBack(mcp, 0)
  checkpoint.setPlan(['RANM', 'RANK'], 1, {
    previous: { step: { action: 'RANM', rows: 2, cols: 2 }, level: 'L1', source: 'original',
      output: { available: true, objectType: 'matrix', depth: 2, formula } },
    next: { action: 'RANK', source: 'previous' },
  })
  const trace: string[] = []
  const result = await runAssistant({
    intent: '/resume', checkpoint,
    provider: { name: 'test', listModels: async () => [], complete: async () => assert.fail() },
    openCalculator: async () => ({
      ...mcp,
      async callTool(name, args, signal) {
        trace.push(name)
        if (name === 'lock_input') {
          host.stack[1] = '[[1 2] [2 4]]'
          return { token: 'test' }
        }
        if (name === 'unlock_input' || name === 'cancel') return { ok: true }
        return mcp.callTool(name, args, signal)
      },
    }),
  })
  assert.equal(trace[0], 'lock_input')
  assert.equal(trace.at(-1), 'unlock_input')
  assert.deepEqual(result.keys, [])
  assert.match(result.answer, /不一致/)
  assert.equal(host.writes, 0)
})
