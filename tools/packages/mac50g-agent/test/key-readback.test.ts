import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runAgent } from '../src/agent.js'
import { readAfterKeys } from '../src/key-readback.js'
import type { MCPToolHandle } from '../src/mcp-client.js'
import type { ToolCall } from '../src/providers/provider.js'

const display = { available: true, text: '1: 125', elements: [{ text: '125', selected: true, x: 113, y: 64 }] }
const idle = { cpuIdle: true, keyboardPending: false, shutdown: false }
const press = { id: 'tap', name: 'press_keys', arguments: { keys: ['one', 'two', 'five'] } }

async function run(calls: ToolCall[], reply: (name: string) => unknown) {
  const trace: string[] = []
  const mcp: MCPToolHandle = {
    listTools: async () => ['press_keys', 'get_status', 'read_display_text', 'hold_key'].map(name => ({ name })),
    callTool: async name => {
      trace.push(name)
      return reply(name) ?? (name === 'read_display_text' ? display : name === 'get_status' ? idle : {})
    },
    close: async () => {},
  }
  let endOfTools = 0
  let results: Record<string, any>[] = []
  const result = await runAgent({
    mcp, intent: '读屏', options: { settleMs: 0, maxIterations: 2 },
    provider: {
      name: 'capture', listModels: async () => [],
      complete: async ({ messages, tools, system }) => {
        assert.match(tools.find(t => t.name === 'press_keys')!.description!, /自动返回 display/)
        assert.match(system, /无需再调 read_display_text/)
        results = messages.flatMap(m => m.role === 'tool_result' ? [JSON.parse(String(m.content))] : [])
        endOfTools = trace.length
        return results.length ? { kind: 'final', text: '125' } : { kind: 'tool_calls', calls }
      },
    },
  })
  // 排除最终答复的独立核验。
  return { results, result, trace: trace.slice(1, endOfTools) }
}

test('整批键只回读一次，等唤醒、键盘队列和 CPU 依次完成后将布局交给模型', async () => {
  const states = [{ ...idle, shutdown: true, keyboardPending: true }, { ...idle, cpuIdle: false }, idle]
  const { results, trace, result } = await run([press], name => {
    if (name === 'get_status') return states.shift()
    if (name === 'press_keys') return { accepted: press.arguments.keys, rejected: [], cancelled: false }
  })
  assert.deepEqual(trace, ['press_keys', 'get_status', 'get_status', 'get_status', 'read_display_text'])
  assert.deepEqual(results[0].display, display)
  assert.deepEqual(result.keys, press.arguments.keys)
  assert.equal(result.toolCallCount, 1)
})

test('组合键延迟至最后一个键释放才读屏', async () => {
  const hold = (down: boolean) => ({ id: String(down), name: 'hold_key', arguments: { key: 'leftShift', down } })
  const arcsin = { ...press, arguments: { keys: ['sine'] } }
  const { trace, results } = await run([hold(true), arcsin, hold(false)], name => {
    if (name === 'hold_key') return { accepted: true, changed: true }
    if (name === 'press_keys') return { accepted: arcsin.arguments.keys }
  })
  assert.deepEqual(trace, ['hold_key', 'press_keys', 'hold_key', 'get_status', 'read_display_text'])
  assert.equal(results[1].deferredUntilRelease, true)
  assert.deepEqual(results[2].display, display)
})

test('按键部分取消只计已接收的键，读屏失败仍保留按键证据', async () => {
  const partial = await run([press], () => ({ accepted: ['one'], cancelled: true }))
  assert.deepEqual(partial.result.keys, ['one'])
  assert.deepEqual(partial.trace, ['press_keys'])
  let fail = true
  const { results, result } = await run([press], name => {
    if (name === 'press_keys') return { accepted: press.arguments.keys }
    if (name === 'read_display_text' && fail) { fail = false; throw new Error('LCD unavailable') }
  })
  assert.match(results[0].readbackError, /LCD unavailable/)
  assert.deepEqual(results[0].accepted, result.keys)
})

test('等待空闲时可以立即停止，不能继续读临时帧', async () => {
  const controller = new AbortController()
  const mcp: MCPToolHandle = {
    listTools: async () => [], close: async () => {},
    callTool: async name => {
      assert.equal(name, 'get_status')
      controller.abort()
      return { ...idle, keyboardPending: true }
    },
  }
  await assert.rejects(readAfterKeys(mcp, 0, false, controller.signal), { name: 'AbortError' })
})
