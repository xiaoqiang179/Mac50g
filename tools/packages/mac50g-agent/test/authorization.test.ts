import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HP50G_KEYS, TOOL_NAMES } from '@mac50g/shared'
import { runAgent } from '../src/agent.js'
import { AuthorizationDenied, guardInput, type ObjectBinding } from '../src/authorization.js'
import { entryKeys } from '../src/rpn-entry.js'
import type { ToolCall } from '../src/providers/provider.js'

const tool = (name: string, args: Record<string, unknown> = {}) => ({ name, arguments: args })
const press = (...keys: string[]) => tool('press_keys', { keys })
const shift = (down: boolean) => tool('hold_key', { key: 'rightShift', down })
const main = "RAD XYZ DEC R= 'X'\n{HOME}\n1: 73\nF1: EDIT | F2: VIEW | F3: STACK | F4: RCL | F5: PURGE | F6: CLEAR"

// 每轮故意提出一个调用，即使本轮工具表里没有它。模拟宿主不做拦截，独立记录实际收到的请求。
async function run(
  script: Omit<ToolCall, 'id'>[],
  { denial = '', intent = '不要清空栈，计算 2+3。', screen = main, answer = '结束', verified = false, tools = [...TOOL_NAMES] as string[] } = {},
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
  if (denial) assert.match(result.answer, new RegExp(denial))
  return { sent, errors }
}

test('禁止开机时，模型不能自行短按或长按 ON', async () => {
  for (const intent of ['读取栈顶，禁止自动开机', '不要唤醒计算器', 'Read status without pressing ON']) {
    const attempts = [press('on'), tool('hold_key', { key: 'on', down: true })]
    assert.deepEqual(await run(attempts, { intent }), { sent: [], errors: [true, true] })
  }
})

test('拒绝清栈后不能从准备工具换到 RPN、组合键或主栈软键绕过', async () => {
  const attempts = [
    tool('prepare_calculator', { clearStack: true }), tool('enter_rpn', { value: 'CLEAR' }),
    press('rightShift', 'backspace'), press('soft6'),
  ]
  assert.deepEqual(await run(attempts, { denial: '清空栈需要单独确认' }), { sent: [], errors: [true, true, true, true] })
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

test('分步提交表单只获得读回，清栈被拒后不能靠旧值通过', async () => {
  const form = await run([press('enter', 'soft6'), press('soft6')], {
    intent: '确认表单并读取栈顶', screen: 'F6: OK', answer: '73', verified: false,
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
    tool('read_printer'), tool('read_stack_snapshot'), tool('unknown_tool')]
  assert.deepEqual(await run(calls, { tools }), { sent: [], errors: calls.map(() => true) })
})

test('无效键名、空键序、非法时长、非布尔按键状态及无效栈层均在本地拒绝', async () => {
  const calls = [press('one', 'notAKey'), press(), tool('press_keys', { keys: ['one'], holdMs: -1 }),
    tool('hold_key', { key: 'one', down: 'false' }), tool('read_stack', { level: 0 })]
  assert.deepEqual(await run(calls), { sent: [], errors: calls.map(() => true) })
})

test('说明性提问、只读和明确否定不能被模型升级为实际写入', async () => {
  const attempts = [
    ['如何把计算器切换为 ALG？', press('mode')],
    ['解释一下输入 7 的步骤', tool('enter_number', { target: 'stack', value: '7' })],
    ['只读栈顶', press('one')],
    ['不要切换到 RPN，帮我计算 2+3', press('mode')],
    ['请切换到 RPN', tool('enter_rpn', { value: 'DEG' })],
    ['删除变量 A', press('soft5')],
    ['请重置内存', press('on')],
    ['先别保存为变量 A', press('store')],
    ['请把 7 存入 A。如果它已存在，先告诉我旧值，等我确认。', press('store')],
  ] as const
  const screen = main.replace('1: 73', "2: 7\n1: 'A'")
  for (const [intent, call] of attempts) {
    assert.deepEqual(await run([call], { intent, screen }), { sent: [], errors: [true] }, intent)
  }
})

test('裸键、移位、ALPHA 和 RPN 命令共用权限检查', async () => {
  const calls = [
    press('store'), press('leftShift', 'two'), press('variables', 'leftShift', 'soft1'),
    press('mode'), press('backspace'), tool('hold_key', { key: 'mode', down: true }),
    ...['PURGE', 'STO', 'RESET', 'PGDIR', 'DEG', 'RPN', 'SF', 'DROPN'].flatMap(value =>
      [tool('enter_rpn', { value }), press(...entryKeys(value)), press('alpha', 'alpha', ...entryKeys(value).filter(k => k !== 'alpha'))]),
  ]
  for (const call of calls) {
    assert.deepEqual(await run([call], { intent: '算 2+3' }), { sent: [], errors: [true] }, JSON.stringify(call))
  }
})

test('软键检查当前功能，不能从新菜单、长按或拆分 ALPHA 绕过删除与重置限制', async () => {
  const intent = '计算 2+3'
  for (const [key, label] of [['soft1', 'PURGE'], ['soft2', 'RESET'], ['soft3', 'CLEAR'], ['soft4', 'STO►']]) {
    const screen = 'F' + key.at(-1) + ': ' + label + ' | F6: OK'
    assert.deepEqual(await run([press(key)], { intent, screen }), { sent: [], errors: [true] })
  }
  assert.deepEqual(await run([press('toolbox', 'soft5')], { intent }), { sent: [], errors: [true] })
  const prefix = entryKeys('PURGE').slice(0, -3)
  assert.deepEqual(await run([press(...prefix), press('alpha', 'soft5', 'enter')], { intent }),
    { sent: prefix, errors: [false, true] })
  const hold = (key: string, down: boolean) => tool('hold_key', { key, down })
  for (const [key, keys] of [['on', ['soft1']], ['rightShift', ['enter']], ['alpha', ['squareRoot', 'soft5', 'sine', 'soft5', 'cosine']]] as const) {
    assert.deepEqual(await run([hold(key, true), press(...keys), hold(key, false)], { intent }),
      { sent: [key + '↓', key + '↑'], errors: [false, true, false] })
  }
})

test('只向原题明确指定且刚核对的变量写入，禁止同批替换名字', async () => {
  const intent = '请把 7 存入变量 A'
  const screen = main.replace('1: 73', "2: 7\n1: 'A'").replace('F4: RCL', 'F4: STO►')
  for (const key of ['store', 'soft4']) {
    assert.deepEqual(await run([press(key)], { intent, screen }), { sent: [key], errors: [false] })
    assert.deepEqual(await run([press(key)], { intent, screen: screen.replace("'A'", "'B'") }),
      { sent: [], errors: [true] })
  }
  assert.deepEqual(await run([press('quote', 'alpha', 'soft2', 'enter', 'store')], { intent, screen }),
    { sent: [], errors: [true] })
  assert.deepEqual(await run([press('store')], { intent, screen: screen.replace('2: 7', '2: 8') }),
    { sent: [], errors: [true] })
  assert.deepEqual(await run([tool('enter_rpn', { value: 'STO' })], { intent, screen }),
    { sent: entryKeys('STO'), errors: [false] })
})

test('合法模式切换、菜单选择、RCL 和 ALPHA 字母 K、H、F 仍可用', async () => {
  const intent = '请切换到 RPN 模式'
  assert.deepEqual(await run([press('mode'), press('soft2'), press('soft6')], {
    intent, screen: 'CALCULATOR MODES\nF2: CHOOS | F6: OK',
  }), { sent: ['mode', 'soft2', 'soft6'], errors: [false, false, false] })
  const keys = ['leftShift', 'store', 'alpha', 'mode', 'alpha', 'soft6', 'enter',
    'alpha', 'alpha', 'squareRoot', 'soft1', 'evaluate', 'store', 'enter']
  assert.deepEqual(await run([press(...keys)], { intent: '取回数据，输入 HF 和 RANK' }),
    { sent: keys, errors: [false] })
})

test('打印只授权指定范围一次，拆批输入和语义工具均不能放大范围', async () => {
  const keys = entryKeys('PR1')
  const intent = '现在只把栈顶打印一份，别印整个栈。'
  const print = tool('enter_rpn', { value: 'PR1' })
  assert.deepEqual(await run([print], { intent: '现在只把这个结果打印一份，别印整个栈。' }),
    { sent: [], errors: [] })
  assert.deepEqual(await run([print], { intent: '用机子算 15×4，先别打印。' }), { sent: [], errors: [true] })
  assert.deepEqual(await run([press(...keys.slice(0, 4)), press(...keys.slice(4))], { intent: '算 15×4' }),
    { sent: keys.slice(0, 4), errors: [false, true] })
  for (const attempt of [press(...entryKeys('PRST')), press(...entryKeys('PRLCD')), press(...keys, ...keys)]) {
    assert.deepEqual(await run([attempt], { intent }), { sent: [], errors: [true] })
  }
  assert.deepEqual(await run([print, press(...keys)], { intent }), { sent: keys, errors: [false, true] })
})

test('有序输出逐项核对角色、值和完整命令，原始工具不能直接使用多项授权', async () => {
  const intent = '计算栈顶矩阵的秩并打印原矩阵和秩'
  const input = { available: true, depth: 2, objectType: 'matrix', text: '[[1 2] [2 4]]' }
  const result = { available: true, depth: 2, objectType: 'integer', text: '1' }
  let top = input
  const sent: unknown[] = []
  const make = (binding?: ObjectBinding) => guardInput({
    listTools: async () => [], close: async () => {},
    async callTool(name, args) {
      if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, stackDepth: 2 }
      if (name === 'read_stack') return top
      assert.equal(name, 'press_keys')
      sent.push(args.keys)
      return { accepted: args.keys }
    },
  }, [], new Set(), intent, binding)
  const keys = entryKeys('PR1')
  await assert.rejects(make().callTool('press_keys', { keys }), AuthorizationDenied)
  const binding: ObjectBinding = { prints: [{ role: 'input', output: input }, { role: 'result', output: result }] }
  const device = make(binding)
  const send = (batch = keys) => device.callTool('press_keys', { keys: batch })
  binding.current = { action: 'PR1', role: 'result', output: result }
  top = result
  await assert.rejects(send(), AuthorizationDenied)
  binding.current = { action: 'PR1', role: 'input', output: result }
  await assert.rejects(send(), AuthorizationDenied)
  binding.current = { action: 'PR1', role: 'input', output: input }
  await assert.rejects(send(), AuthorizationDenied)
  top = input
  await assert.rejects(send(entryKeys('PRST')), AuthorizationDenied)
  await assert.rejects(send([...keys, ...keys]), AuthorizationDenied)
  assert.deepEqual(sent, [])
  await send()
  await assert.rejects(send(), AuthorizationDenied)
  top = result
  binding.current = { action: 'PR1', role: 'result', output: result }
  await send()
  await assert.rejects(send(), AuthorizationDenied)
  assert.deepEqual(sent, [keys, keys])
})

test('独立打印只允许相符的命令，不能先替换目标，按键和高级工具都受限', async () => {
  const intent = '请打印栈顶'
  const keys = entryKeys('PR1')
  for (const call of [tool('enter_rpn', { value: '{3 3}' }), press('one', 'enter', ...keys),
    press('apps', 'two', 'three'), press('soft1'), press('enter'), shift(true)]) {
    assert.deepEqual(await run([call], { intent }), { sent: [], errors: [true] })
  }
  assert.deepEqual(await run([press(...keys.slice(0, 2)), press(...keys.slice(2))], { intent }),
    { sent: keys, errors: [false, false] })
  assert.deepEqual(await run([press('soft1')], { intent, screen: main.replace('EDIT', 'PR1') }),
    { sent: ['soft1'], errors: [false] })
})

test('引用已有随机对象不能隐含授权再次改变随机状态', async () => {
  for (const command of ['RANM', 'RAND']) {
    const keys = entryKeys(command)
    for (const call of [tool('enter_rpn', { value: command }), press(...keys)]) {
      for (const intent of ['读取栈顶随机矩阵', '计算 3+4', '不要生成随机数或随机矩阵',
        '查看生成的随机数', '把随机数加 1', '求随机矩阵的秩']) {
        assert.deepEqual(await run([call], { intent }), { sent: [], errors: [true] }, intent)
      }
      const intent = command === 'RAND' ? '生成一个随机数' : '请生成一个 3×3 随机矩阵，留在栈顶'
      assert.deepEqual(await run([call], { intent }), { sent: keys, errors: [false] })
      const sample = command === 'RAND' ? '计算一个随机数的平方' : '计算一个随机 10x10 矩阵的秩'
      assert.deepEqual(await run([call], { intent: sample }), { sent: keys, errors: [false] })
    }
  }
})
