import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTaskVerification } from '../src/task-verification.js'
import type { MCPToolHandle } from '../src/mcp-client.js'
import { entryKeys } from '../src/rpn-entry.js'
import { readBack } from '../src/verify.js'

const intent = '求 cos(x) 在 x 趋于 3 时的极限'
const screen = "RAD XYZ DEC R= 'X'\nF1: SUBST | F2: lim"
function scenario(request = intent, stack = ['X=3', 'COS(X)'], text = screen) {
  const keys: string[] = []
  const mcp: MCPToolHandle = {
    listTools: async () => [], close: async () => {},
    async callTool(name, args) {
      if (name === 'get_status') return { stackDepth: stack.length, cpuIdle: true, keyboardPending: false, shutdown: false }
      if (name === 'read_display_text') return { available: true, text }
      if (name === 'read_stack') return { available: true, formula: stack[Number(args.level) - 1] }
      throw new Error(name)
    },
  }
  const task = createTaskVerification(request, mcp)
  const press = (...batch: string[]) => task.execute({ id: 'step', name: 'press_keys', arguments: { keys: batch } }, async () => {
    keys.push(...batch)
    return { accepted: batch }
  })
  return { task, mcp, stack, keys, press }
}

test('极限使用现场软键与 RPL 层次，错命令、错原式、错条件和错误模式均零发键', async () => {
  for (const sample of [scenario(intent, ['X=3', 'COS(X)/X']), scenario(intent, ['X=0', 'COS(X)']),
    scenario(intent, ['COS(X)', 'X=3']), scenario(intent, ['COS(X)']), scenario(intent, undefined, screen.replace('RAD', 'DEG'))]) {
    await assert.rejects(sample.press('soft2'))
    assert.deepEqual(sample.keys, [])
  }
  const sample = scenario()
  await assert.rejects(sample.press('soft1'))
  assert.deepEqual(sample.keys, [])
  await sample.press('soft2')
  assert.deepEqual(sample.keys, ['soft2'])
})

test('分批执行 CALC 菜单后只接受稳定读回的预期栈深', async () => {
  const { task, press, keys, stack, mcp } = scenario()
  await press('leftShift', 'four', 'down')
  await press('enter', 'down')
  await press('enter')
  assert.equal(task.assess('结果为 X=3', await readBack(mcp, 0), keys).verified, false)
  stack.splice(0, 2, 'COS(3)')
  assert.equal(task.assess('结果为 COS(3)', await readBack(mcp, 0), keys).status, 'verified')
  await assert.rejects(press('enter'))
})

test('同样的栈值只能证明读取现值，新运算还需核对实际输入和操作', async () => {
  const evidence = { stack: { text: '5' } }
  const answer = '结果为 5'
  const read = scenario('只读当前栈顶')
  assert.equal(read.task.assess(answer, evidence, []).status, 'verified')
  const { task, press, keys } = scenario('不要清空栈，计算 2+3')
  assert.equal(task.assess(answer, evidence, []).status, 'insufficient')
  await press('two', 'enter', 'three', 'add')
  assert.equal(task.assess(answer, evidence, keys).status, 'verified')
  assert.equal(task.assess('结果为 4', evidence, keys).status, 'mismatch')
  assert.equal(task.assess(answer, { pending: true }, keys).status, 'pending')
  assert.equal(task.assess(answer, { readbackError: '未就绪' }, keys).status, 'failed')
  const wrong = scenario('计算 2+3')
  await wrong.press('one', 'enter', 'four', 'add')
  assert.equal(wrong.task.assess(answer, evidence, wrong.keys).verified, false)
  assert.equal(scenario('播放声音').task.assess(answer, evidence, []).status, 'readback')
})

test('中文乘法必须在原栈顶上新增一层结果', async () => {
  const { task, press, keys } = scenario('用计算器重新算一遍 6 乘 7，原来的也留着。')
  await press('six', 'enter', 'seven', 'multiply')
  const evidence = { stack: { text: '42' }, environment: { host: { stackDepth: 3 } } } as import('../src/verify.js').ReadBack
  assert.equal(task.assess('结果为 42', evidence, keys, 2).verified, true)
  assert.equal(task.assess('结果为 42', evidence, keys, 3).verified, false)
})

async function arithmeticRun(intent: string, batch: string[], text: string, answer = '结果为 ' + text) {
  const { task, press, keys } = scenario(intent)
  await press(...batch)
  return task.assess(answer, { stack: { text } }, keys)
}

test('按键还原的整棵算式须与原题一致，不能只验末尾子式或改变括号', async () => {
  const product = ['three', 'enter', 'four', 'multiply']
  const full = ['two', 'enter', ...product, 'add']
  const grouped = ['two', 'enter', 'three', 'add', 'four', 'multiply']
  assert.equal((await arithmeticRun('计算 2+3*4', product, '12')).verified, false)
  assert.equal((await arithmeticRun('计算 2+3*4', full, '14')).verified, true)
  assert.equal((await arithmeticRun('计算 (2+3)×4', full, '14')).verified, false)
  assert.equal((await arithmeticRun('计算 (2+3)×4', grouped, '20')).verified, true)
  assert.equal((await arithmeticRun('计算 2 加 3 乘以 4', full, '14')).verified, true)
  assert.equal((await arithmeticRun('计算 2+3*', grouped.slice(0, 4), '5')).verified, false)
})

test('单独算式的证据不能覆盖输出、额外动作或未核实的约束', async () => {
  const sum = ['two', 'enter', 'three', 'add']
  for (const intent of ['计算 2+3 并打印结果', '计算 2+3，然后保存到 A', '精确计算 2+3', '计算 2+3，求平方']) {
    const result = await arithmeticRun(intent, sum, '5', '结果为5，已打印。')
    assert.equal(result.status, 'readback', intent)
    assert.equal(result.verified, false)
    assert.match(result.answer, /读回 5/)
    assert.doesNotMatch(result.answer, /已打印/)
  }
  assert.equal((await arithmeticRun('计算 2+3，先别打印。', sum, '5')).verified, true)
  assert.equal((await arithmeticRun('用机子算 15×4，先别打印。', ['one', 'five', 'enter', 'four', 'multiply'], '60')).verified, true)
  assert.equal((await arithmeticRun('计算 2+3', ['two', 'on', ...sum.slice(1)], '5')).verified, false)
})

test('极限命令与对象均已核对，也不能把其他未执行的请求标为已验证', async () => {
  const { task, press, keys, stack, mcp } = scenario(intent + '，并打印结果')
  await press('soft2')
  stack.splice(0, 2, 'COS(3)')
  const result = task.assess('结果为 COS(3)，已打印。', await readBack(mcp, 0), keys)
  assert.equal(result.status, 'readback')
  assert.equal(result.verified, false)
  assert.doesNotMatch(result.answer, /已打印/)
})

test('基础按键也不会展示与读回有冲突或无法确认的结论', async () => {
  const sum = ['two', 'enter', 'three', 'add']
  const result = await arithmeticRun('计算 2+3', sum, '5', '结果为5，最终答案应为6。')
  assert.equal(result.verified, false)
  assert.match(result.answer, /读回 5/)
  assert.doesNotMatch(result.answer, /6/)
})

test('蜂鸣器只报告收到的命令，旧栈和模型自述都不能证明听到了声音', async () => {
  const { task, press, keys } = scenario('请用蜂鸣器发声')
  const claim = '已听到 440 Hz 的声音'
  const evidence = { stack: { text: '440' } }
  assert.match(task.assess(claim, evidence, keys).answer, /未能核实/)
  await press(...entryKeys('BEEP'))
  const report = task.assess(claim, evidence, keys)
  assert.equal(report.verified, false)
  assert.match(report.answer, /已接收 BEEP.*无法确认是否发声/)
  assert.doesNotMatch(report.answer, /已听到/)
})
