import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HP50G_KEYS, TOOL_NAMES } from '@mac50g/shared'
import { runAgent } from '../src/agent.js'
import type { ToolCall } from '../src/providers/provider.js'

const tool = (name: string, args: Record<string, unknown> = {}) => ({ name, arguments: args })
const press = (...keys: string[]) => tool('press_keys', { keys })
const main = "RAD XYZ DEC R= 'X'\n{HOME}\n1: 73\nF1: EDIT | F2: VIEW | F3: STACK | F4: RCL | F5: PURGE | F6: CLEAR"

// 每轮故意提出一个调用，即使本轮工具表里没有它。模拟宿主不做拦截，独立记录实际收到的请求。
async function run(
  script: Omit<ToolCall, 'id'>[],
  { intent = '不要清空栈，计算 2+3。', screen = main, tools = [...TOOL_NAMES] as string[] } = {},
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
          : { kind: 'final', text: '结束' }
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
  return { sent, errors }
}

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
