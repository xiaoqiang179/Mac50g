import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runAgent } from '../src/agent.js'
import type { MCPToolHandle } from '../src/mcp-client.js'
import { enterNumber, numberKeys } from '../src/number-entry.js'
import { enterRPN } from '../src/rpn-entry.js'

const cell = (text: string, x: number, y: number, selected = false, height = 8) => ({
  text, x, y, height, width: text.length * (height === 6 ? 4 : 6), selected, inverted: selected,
})
const lcd = (text: string, ...elements: ReturnType<typeof cell>[]) => ({
  text, elements, width: 131, height: 80, available: true,
})
const rpn = lcd("RAD XYZ HEX R= 'X'\n{HOME}\n2:\n1: 2\nF1: VAR", cell('1:', 0, 64))
const alg = lcd("RAD XYZ HEX R= 'X' ALG\n{HOME}\nF1: EDIT")
const field = { target: 'field', x: 20, y: 18, value: '-20000.75' }
const form = lcd('X: 0.00\nY: 0.00', cell('0.00', 20, 18, true), cell('0.00', 20, 27))
const filled = lcd('X: -20,000.75\nY: 0.00', cell('-20,000.75', 20, 18), cell('0.00', 20, 27, true))

function fixture(before: unknown, after: unknown, text = '-12.34', depth = 2) {
  const taps: Record<string, unknown>[] = []
  const trace: string[] = []
  const mcp: MCPToolHandle = {
    listTools: async () => ['get_status', 'read_display_text', 'read_stack', 'press_keys'].map(name => ({ name })),
    callTool: async (name, args) => {
      trace.push(name)
      switch (name) {
        case 'get_capabilities': return {}
        case 'get_status': return { cpuIdle: true, keyboardPending: false, stackDepth: taps.length ? depth : 1 }
        case 'read_display_text': return taps.length ? after : before
        case 'press_keys': taps.push(args); return { accepted: args.keys }
        case 'read_stack': return { available: !!text, depth, text, objectType: 'real' }
        default: throw new Error(name)
      }
    },
    close: async () => {},
  }
  return { mcp, trace, taps }
}

test('按十进制原文生成按键，符号在数字后，恰好确认一次', () => {
  assert.deepEqual(numberKeys('140000'), ['one', 'four', 'zero', 'zero', 'zero', 'zero', 'enter'])
  assert.deepEqual(numberKeys(' −.5 '), ['zero', 'decimal', 'five', 'negate', 'enter'])
  assert.deepEqual(numberKeys('+12.'), ['one', 'two', 'decimal', 'enter'])
  assert.deepEqual(numberKeys('-20000.75'),
    ['two', 'zero', 'zero', 'zero', 'zero', 'decimal', 'seven', 'five', 'negate', 'enter'])
  for (const v of [1, '', '.', '-', '1,200', '3.4.5', '1E2', '1 2', '1\nCLEAR', '4'.repeat(101)]) {
    assert.throws(() => numberKeys(v))
  }
})

test('RPN 与 ALG 主界面使用相同节拍并核对新栈顶，不依赖当前软菜单', async () => {
  for (const screen of [rpn, alg]) {
    const { mcp, taps, trace } = fixture(screen, screen)
    const progress: string[] = []
    const result = await enterNumber(mcp, { target: 'stack', value: '-12.340' }, progress, 0)
    assert.deepEqual(taps, [{ keys: numberKeys('-12.340'), intervalMs: 150, holdMs: 60 }])
    assert.deepEqual(progress, result.keys)
    assert.equal(result.matched, true)
    assert.equal(result.observed, '-12.34')
    assert.deepEqual(trace, ['get_status', 'read_display_text', 'press_keys', 'get_status', 'read_display_text', 'read_stack'])
  }
})

test('不将旧栈顶当作新输入，不掩盖漏键或长整数末位差异，不擅自重试', async () => {
  for (const [value, observed, depth, expected] of [
    ['140000', '1400', 2, false], ['140000', '140000', 1, null], ['140000', '', 2, null],
    ['9007199254740993', '9007199254740992', 2, false],
  ] as const) {
    const { mcp, taps } = fixture(rpn, rpn, observed, depth)
    assert.equal((await enterNumber(mcp, { target: 'stack', value }, [], 0)).matched, expected)
    assert.equal(taps.length, 1)
  }
})

test('表单按原坐标核对千分位、金额末尾的零，不能以新焦点或后台栈值代替', async () => {
  for (const [screen, expected] of [
    [filled, true], [lcd('X: -2000\nY: -20000.75', cell('-2000', 20, 18), cell('-20000.75', 20, 27, true)), false],
    [lcd('Y: -20000.75', cell('-20000.75', 20, 27, true)), null],
    [{ available: false }, null],
  ] as const) {
    const { mcp, trace } = fixture(form, screen)
    const result = await enterNumber(mcp, field, [], 0)
    assert.equal(result.matched, expected)
    assert.equal(result.display, screen)
    assert.ok(!trace.includes('read_stack'))
  }
})

test('小字表单兼容标签和值合并，支持同一行左右字段各自核对', async () => {
  const first = lcd('Start: 0. 6.5', cell('0.', 25, 9, true, 6), cell('6.5', 98, 9, false, 6))
  const second = lcd('Start:−4.25 6.5', cell('Start:−4.25', 1, 9, false, 6), cell('6.5', 98, 9, true, 6))
  const last = lcd('Start:−4.25 .5', cell('Start:−4.25', 1, 9, false, 6), cell('.5', 98, 9, false, 6))
  const left = await enterNumber(fixture(first, second).mcp, { ...field, x: 25, y: 9, value: '-4.25' }, [], 0)
  const right = await enterNumber(fixture(second, last).mcp, { ...field, x: 98, y: 9, value: '0.50' }, [], 0)
  assert.equal(left.matched, true)
  assert.equal(right.matched, true)
})

test('错位、未知焦点、非数值、编辑中和参数错误均不发键', async () => {
  const stack = { target: 'stack', value: '2' }
  for (const [screen, args] of [
    [form, { ...field, y: 27 }], [form, { ...field, x: undefined }], [form, { ...field, target: 'auto' }],
    [rpn, field], [form, stack], [rpn, { ...stack, y: 0 }], [rpn, { ...stack, keys: ['enter'] }],
    [lcd('End', cell('End', 20, 18, true)), field],
    [lcd('0 1', cell('0', 20, 18, true), cell('1', 50, 18, true)), field],
    [lcd('X: 0\n12◄', ...form.elements), field], [lcd('X: 0\n12', ...form.elements, cell('12', 0, 64)), field],
    [lcd(alg.text.split('\nF1')[0] + '\n4', cell('4', 0, 64)), stack],
    [lcd('RAD XYZ HEX\n{HOME}\n1: 2\n4'), stack], [{ ...rpn, stackSummary: '1: 2' }, stack],
  ] as const) {
    const { mcp, taps } = fixture(screen, filled)
    await assert.rejects(enterNumber(mcp, args, [], 0))
    assert.equal(taps.length, 0)
  }
})

test('enter_rpn 的单个负小数共用录入逻辑，仍拒绝 ALG', async () => {
  const { mcp, taps } = fixture(rpn, rpn)
  await enterRPN(mcp, '-12.34', [], 0)
  assert.deepEqual(taps[0]?.keys, numberKeys('-12.34'))
  await assert.rejects(enterRPN(fixture(alg, alg).mcp, '-12.34', [], 0), /空闲主界面/)
})

test('模型一次调用即可拿到录入按键、核对结果和新的选中项', async () => {
  const { mcp, taps } = fixture(form, filled, '')
  let replies = 0
  const result = await runAgent({
    mcp, intent: '录入金额', options: { settleMs: 0, maxIterations: 2 },
    provider: {
      name: 'capture', listModels: async () => [],
      complete: async ({ messages, tools, system }) => {
        assert.ok(tools.some(t => t.name === 'enter_number'))
        assert.match(system, /独立数值优先用 enter_number/)
        if (!replies++) return { kind: 'tool_calls', calls: [{ id: 'n', name: 'enter_number', arguments: field }] }
        const reply = messages.find(m => m.role === 'tool_result')
        assert.ok(reply && reply.role === 'tool_result')
        const content = JSON.parse(String(reply.content))
        assert.equal(content.matched, true)
        assert.equal(content.observed, '-20,000.75')
        assert.deepEqual(content.display, filled)
        assert.deepEqual(content.keys, numberKeys(field.value))
        return { kind: 'final', text: '已录入' }
      },
    },
  })
  assert.equal(replies, 2)
  assert.equal(result.toolCallCount, 1)
  assert.equal(taps.length, 1)
  assert.deepEqual(result.keys, numberKeys(field.value))
})
