// 复用 eval:smoke 的私有 Swift 宿主。模拟学员与导师共享机器，只有学员持有写入句柄。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTutor } from '../packages/mac50g-agent/dist/src/tutor.js'
import { requireReady } from '../packages/mac50g-agent/dist/src/key-readback.js'
import { withHost } from './host.mjs'

test('隔离 ROM 跟练、纠错和独立作答。全程无导师按键或输入锁', async () => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const tutor = createTutor()
    const expected = []
    const calls = []
    let open = 0
    async function check(intent = '检查') {
      const result = await tutor.run({
        intent,
        provider: { async complete() { assert.fail('不应调用模型') } },
        async openCalculator() {
          open++
          return {
            async callTool(name, args, signal) {
              calls.push(name)
              assert.ok(['get_status', 'read_display_text', 'read_stack'].includes(name))
              const response = await client.callTool(name, args, signal)
              if (name === 'get_status') assert.equal(response.inputLocked, false)
              return response
            },
            async close() { open-- },
          }
        },
      })
      assert.equal(open, 0)
      assert.deepEqual(result.keys, [])
      assert.ok(calls.every(name => ['get_status', 'read_display_text', 'read_stack'].includes(name)))
      assert.deepEqual(edges().map(({ key, down }) => (down ? '>' : '<') + key), expected)
      return result
    }
    async function student(sequence) {
      const keys = sequence.split(' ')
      const state = await requireReady(client)
      assert.equal(state.inputLocked, false)
      const pressed = await client.callTool('press_keys', { keys, intervalMs: 300, holdMs: 60 })
      assert.deepEqual(pressed.accepted, keys)
      assert.equal(pressed.cancelled, false)
      expected.push(...keys.flatMap(key => ['>' + key, '<' + key]))
      await requireReady(client)
    }

    assert.match((await check('/tutor')).answer, /12 并按 ENTER/)
    await student('one two three four')
    assert.match((await check()).answer, /1234.*两次 ⌫/)
    await check('暂停')
    await student('backspace backspace enter')
    assert.match((await check('继续')).answer, /栈顶已有 12.*输入 34/)
    await student('three four')
    assert.match((await check()).answer, /按 ×/)
    await student('multiply')
    assert.match((await check()).answer, /408.*独立计算 23 × 15/)
    await student('two three enter one five')
    assert.doesNotMatch((await check()).answer, /按 ×|345/)
    await student('multiply')
    const result = await check()
    assert.equal(result.tutor.outcome, 'independent')
    assert.match(result.answer, /345/)
    for (const [index, value] of ['345', '408', '73'].entries()) {
      assert.equal((await client.callTool('read_stack', { level: index + 1 })).text, value)
    }
  })
})
