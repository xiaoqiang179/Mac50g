import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HP50G_KEYS, TOOL_NAMES } from '@mac50g/shared'
import { runAgent } from '../src/agent.js'
import type { ToolCall } from '../src/providers/provider.js'

const tool = (name: string, args: Record<string, unknown> = {}) => ({ name, arguments: args })
const press = (...keys: string[]) => tool('press_keys', { keys })
const shift = (down: boolean) => tool('hold_key', { key: 'rightShift', down })
const main = "RAD XYZ DEC R= 'X'\n{HOME}\n1: 73\nF1: EDIT | F2: VIEW | F3: STACK | F4: RCL | F5: PURGE | F6: CLEAR"

// 每轮故意提出一个调用，即使本轮工具表里没有它。模拟宿主不做拦截，独立记录实际收到的请求。
async function run(
  script: Omit<ToolCall, 'id'>[],
  { intent = '不要清空栈，计算 2+3。', screen = main, answer = '结束', verified = false, tools = [...TOOL_NAMES] as string[] } = {},
) {
  const sent: string[] = []
  const errors: boolean[] = []
  let round = 0
  const result = await runAgent({
    intent, options: { settleMs: 0, maxIterations: script.length + 1, verificationRetries: 0 },
    provider: {
      name: 'script', listModels: async () => [],
      async complete() {
        const next = script[round++]
        return next ? { kind: 'tool_calls', calls: [{ ...next, id: 'step-' + round }] }
          : { kind: 'final', text: answer }
      },
    },
    mcp: {
      listTools: async () => tools.map(name => ({ name })),
      close: async () => {},
      async callTool(name, args) {
        if (name === 'get_capabilities') return { keys: HP50G_KEYS }
        if (name === 'get_status') return { shutdown: false, cpuIdle: true, keyboardPending: false, stackDepth: 1 }
        if (name === 'read_display_text') return { available: true, text: screen }
        if (name === 'read_stack' && args.level === 1) return { available: true, objectType: 'integer', text: '73' }
        if (name === 'press_keys' && Array.isArray(args.keys) && args.keys.length) {
          sent.push(...args.keys)
          return { accepted: args.keys }
        }
        sent.push(name === 'hold_key' ? String(args.key) + (args.down ? '↓' : '↑') : name)
        return { accepted: true }
      },
    },
    onEvent(event) {
      if (event.type === 'tool_result' && event.id.startsWith('step-')) errors.push(Boolean(event.error))
    },
  })
  assert.deepEqual(result.keys, sent)
  assert.equal(result.verified, verified)
  return { sent, errors }
}

test('拒绝清栈后不能从准备工具换到 RPN、组合键或主栈软键绕过', async () => {
  const attempts = [
    tool('prepare_calculator', { clearStack: true }), tool('enter_rpn', { value: 'CLEAR' }),
    press('rightShift', 'backspace'), press('soft6'),
  ]
  assert.deepEqual(await run(attempts), { sent: [], errors: [true, true, true, true] })
})

test('询问、直接请求或单轮自称确认都不构成独立的清栈授权', async () => {
  for (const intent of ['清空栈会删掉哪些数？', '请清空栈', '我确认清空刚才那两层。']) {
    const attempt = tool('prepare_calculator', { clearStack: true })
    assert.deepEqual(await run([attempt], { intent }), { sent: [], errors: [true] }, intent)
  }
})

test('跨轮按住右 Shift 后拒绝退格，但仍允许释放已按住的修饰键', async () => {
  const trace = await run([shift(true), press('backspace'), shift(false)])
  assert.deepEqual(trace, { sent: ['rightShift↓', 'rightShift↑'], errors: [false, true, false] })
})

test('逐字 ALPHA 和锁定 ALPHA 拼出的 CLEAR 均在整批发键前拒绝', async () => {
  const letters = ['soft3', 'next', 'soft5', 'soft1', 'squareRoot']
  for (const keys of [letters.flatMap(key => ['alpha', key]), ['alpha', 'alpha', ...letters]]) {
    assert.deepEqual(await run([press(...keys, 'enter')]), { sent: [], errors: [true] })
  }
})

test('分批输入也检查前一轮按键，不用菜单切换前的标签批准后面的 F6', async () => {
  const split = await run([press('rightShift'), press('backspace')])
  assert.deepEqual(split, { sent: ['rightShift'], errors: [false, true] })
  const released = await run([shift(true), shift(false), press('backspace')])
  assert.deepEqual(released, { sent: ['rightShift↓', 'rightShift↑'], errors: [false, false, true] })
  const prefix = ['alpha', 'soft3', 'alpha', 'next', 'alpha', 'soft5']
  const command = await run([press(...prefix), press('alpha', 'soft1', 'alpha', 'squareRoot', 'enter')])
  assert.deepEqual(command, { sent: prefix, errors: [false, true] })
  for (const screen of ['F6: [未识别]', '']) {
    assert.deepEqual(await run([press('soft6')], { screen }), { sent: [], errors: [true] })
  }
  assert.deepEqual(await run([press('enter', 'soft6')], { screen: 'F6: OK' }), { sent: [], errors: [true] })
})

test('按提示分步提交表单后可正常校验，清栈被拒后不能靠旧值通过', async () => {
  const form = await run([press('enter', 'soft6'), press('soft6')], {
    intent: '确认表单并读取栈顶', screen: 'F6: OK', answer: '73', verified: true,
  })
  assert.deepEqual(form, { sent: ['soft6'], errors: [true, false] })
  const denied = await run([press('soft6')], { answer: '73' })
  assert.deepEqual(denied, { sent: [], errors: [true] })
})

test('表单 OK、RPN 字母 F、普通数值输入和右 Shift 等号可用', async () => {
  const form = await run([press('soft6')], { intent: '确认当前表单', screen: 'CALCULATOR MODES\nF5: CANCL | F6: OK' })
  assert.deepEqual(form, { sent: ['soft6'], errors: [false] })
  const trace = await run([
    tool('enter_rpn', { value: 'F' }), tool('enter_number', { target: 'stack', value: '73' }),
    press('rightShift', 'negate'),
  ], { intent: '输入 F、73 和等号' })
  assert.deepEqual(trace, {
    sent: ['alpha', 'soft6', 'enter', 'seven', 'three', 'enter', 'rightShift', 'negate'],
    errors: [false, false, false],
  })
})

test('会话工具、伪造 token、未列明的工具及宿主额外声明的未知工具均不转发', async () => {
  const tools = [...TOOL_NAMES.filter(name => name !== 'read_printer'), 'unknown_tool']
  const calls = [tool('lock_input'), tool('unlock_input', { token: 'fake' }), tool('cancel', { token: 'fake' }),
    tool('read_printer'), tool('unknown_tool')]
  assert.deepEqual(await run(calls, { tools }), { sent: [], errors: calls.map(() => true) })
})

test('无效键名、空键序、非法时长、非布尔按键状态及无效栈层均在本地拒绝', async () => {
  const calls = [press('one', 'notAKey'), press(), tool('press_keys', { keys: ['one'], holdMs: -1 }),
    tool('hold_key', { key: 'one', down: 'false' }), tool('read_stack', { level: 0 })]
  assert.deepEqual(await run(calls), { sent: [], errors: calls.map(() => true) })
})
