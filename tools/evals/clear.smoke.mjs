// 只运行在 withHost 创建的私有测试计算器上，不连接用户应用，不调用模型。
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { CalculatorSession } from '../packages/mac50g-agent/dist/src/calculator-session.js'
import { clearStack } from '../packages/mac50g-agent/dist/src/clear-stack.js'
import { requireReady } from '../packages/mac50g-agent/dist/src/key-readback.js'
import { withHost } from './host.mjs'

test('隔离 ROM 清栈须独立批准。拒绝、过期或栈变化后均不发送清栈按键', async t => {
  await withHost(['seven', 'three', 'enter', 'four', 'two', 'enter'], async (client, edges) => {
    const events = () => edges().map(e => (e.down ? '>' : '<') + e.key)
    const read = async () => {
      const status = await requireReady(client)
      const stack = []
      for (let level = 1; level <= status.stackDepth; level++) {
        stack.push((await client.callTool('read_stack', { level })).text)
      }
      return stack
    }
    const run = confirmClear => runAssistant({
      intent: '清空栈', confirmClear, openCalculator: async () => client,
      provider: { name: 'unused', async complete() { assert.fail('清栈不调用模型') } },
    })
    assert.deepEqual(await read(), ['42', '73'])
    let offered
    const denied = await run(async request => {
      offered = request
      return false
    })
    assert.deepEqual(offered?.preview, ['42', '73'], denied.answer)
    assert.equal(denied.verified, false)
    assert.match(denied.answer, /拒绝/)
    assert.deepEqual(events(), [])

    // 缩短测试中的确认时限。通过会话获取输入锁，确认回调迟到时禁止发键。
    const session = new CalculatorSession(client)
    await session.lock(30_000)
    try {
      const expired = await clearStack(session.tools, async () => {
        await delay(30)
        return true
      }, undefined, 5)
      assert.equal(expired.verified, false)
      assert.match(expired.answer, /失效/)
      assert.deepEqual(events(), [])
      assert.deepEqual(await read(), ['42', '73'])

      // 测试夹具在确认期间将栈顶加一，保持深度不变。只允许这两次夹具按键。
      const changed = await clearStack(session.tools, async () => {
        await session.tools.callTool('press_keys', { keys: ['one', 'add'], intervalMs: 300, holdMs: 60 })
        await requireReady(client)
        return true
      })
      assert.equal(changed.verified, false)
      assert.match(changed.answer, /变化/)
      assert.deepEqual(changed.keys, [])
      assert.deepEqual(await read(), ['43', '73'])
      assert.deepEqual(events(), ['>one', '<one', '>add', '<add'])
    } finally {
      await session.close()
    }

    const start = events().length
    let approval
    const approved = await run(async ({ depth, preview }) => {
      approval = { depth, preview, locked: (await client.callTool('get_status', {})).inputLocked }
      return true
    })
    assert.deepEqual(approval, { depth: 2, preview: ['43', '73'], locked: true }, approved.answer)
    assert.equal(approved.verified, true, approved.answer)
    assert.deepEqual(approved.keys, ['soft6'])
    assert.deepEqual(events().slice(start), ['>soft6', '<soft6'])
    assert.deepEqual(await read(), [])
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    t.diagnostic(approved.answer)
  })
})
