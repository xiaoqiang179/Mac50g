import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import type { AssistantParams } from '../src/assistant.js'
import { createTutor } from '../src/tutor.js'

const header = "RAD XYZ DEC R= 'X'\n{HOME}\n"
const idle = { romLoaded: true, cpuIdle: true, keyboardPending: false }
const manual = {
  source: 'guide.pdf', page: 3, printed_page: '1-3', start_line: null,
  kind: 'text', text: 'Use ENTER to separate RPN arguments.',
}

function setup() {
  const state = {
    stack: [73], entry: '', screen: '', reads: [] as string[], connects: 0, closes: 0, demos: 0,
    status: { ...idle }, unreadable: false,
  }
  const params: AssistantParams = {
    intent: '',
    provider: {
      name: 'test',
      async complete({ tools }) {
        assert.deepEqual(tools, [])
        return { kind: 'final', text: 'ENTER 用于分隔两个因数。见 guide.pdf 第 1-3 页。' }
      },
      async listModels() { return [] },
    },
    async lookupManual() { return { mode: 'keyword', results: [manual] } },
    async openCalculator() {
      state.connects++
      return {
        async listTools() { assert.fail('导师不能注册执行工具') },
        async callTool(name, args) {
          state.reads.push(name)
          const { stack, entry } = state
          if (name === 'get_status') return { ...state.status, stackDepth: stack.length }
          if (name === 'read_stack') {
            assert.deepEqual(args, { level: 1 })
            return { available: !!stack.length, text: String(stack[0]), objectType: 'integer' }
          }
          if (name === 'read_display_text') {
            const rows = stack.map((n, i) => `${i + 1}: ${n}`).reverse().join('\n') || '1:'
            return {
              available: true, mainRegionUnrecognizedRatio: state.unreadable ? 0.9 : 0,
              text: state.screen || header + rows + (entry ? '\n' + entry + '◄' : '') + '\nF1: EDIT | F6: CLEAR',
            }
          }
          assert.fail('导师越权调用 ' + name)
        },
        async close() { state.closes++ },
      }
    },
  }
  const tutor = createTutor({
    async demonstrate(request) {
      state.demos++
      assert.equal(request.intent, '计算 12 × 34，保留原有栈')
      assert.deepEqual(request.history, [])
      assert.equal(state.connects, state.closes)
      state.stack.unshift(408)
      return { answer: '408', keys: ['multiply'], verified: true, mismatch: false, readBack: true, toolCallCount: 1 }
    },
  })
  async function run(intent: string) {
    const response = await tutor.run({ ...params, intent })
    assert.equal(state.connects, state.closes)
    assert.ok(state.reads.every(name => ['get_status', 'read_display_text', 'read_stack'].includes(name)))
    return response
  }
  return { tutor, state, params, run }
}

test('跟随编辑行和栈逐步教学，乘数顺序可交换，独立练习不提前给出按键', async () => {
  const { tutor, state, run } = setup()
  assert.ok(!tutor.accepts('RPN 的 ENTER 有什么用？'))
  assert.ok(tutor.accepts('教我用 RPN 做乘法'))
  assert.ok(tutor.accepts('带我练'))
  assert.ok(tutor.accepts('/tutor'))
  assert.match((await run('教我用 RPN 做乘法')).answer, /12 并按 ENTER/)
  state.entry = '1234'
  assert.match((await run('下一步')).answer, /1234.*两次 ⌫.*12.*不要清栈/)
  state.entry = '12'
  assert.match((await run('下一步')).answer, /按 ENTER/)
  state.entry = ''
  state.stack.unshift(12)
  assert.match((await run('下一步')).answer, /输入 34/)
  state.entry = '34'
  assert.match((await run('下一步')).answer, /按 ×/)
  state.entry = ''
  state.stack[0] = 408
  const guided = await run('检查')
  assert.equal(guided.tutor.outcome, 'hinted')
  assert.match(guided.answer, /408.*独立计算 23 × 15/)
  state.stack.unshift(23, 15)
  assert.doesNotMatch((await run('检查')).answer, /按 ×|345/)
  state.stack.splice(0, 2, 345)
  const completed = await run('检查')
  assert.deepEqual(completed.tutor, { stage: 'practice', hints: 0, outcome: 'independent' })
  assert.match(completed.answer, /345.*独立完成/)
  assert.equal(state.demos, 0)
  assert.ok(!tutor.accepts('帮我算一道题'))
})

test('旧结果不算进度，跳步的新结果只复盘读回，逐级提示后另计完成', async () => {
  const { state, run } = setup()
  state.stack = [408]
  assert.match((await run('/tutor')).answer, /练习前就有/)
  assert.equal((await run('我做完了')).tutor.outcome, undefined)
  state.stack.unshift(408)
  const jumped = await run('检查')
  assert.equal(jumped.tutor.outcome, 'unknown')
  assert.match(jumped.answer, /无法判断.*23 × 15/)
  assert.match((await run('我不会')).answer, /提示一/)
  assert.match((await run('提示')).answer, /键位.*Shift/)
  assert.match((await run('再提示')).answer, /23 → ENTER → 15 → ×/)
  state.stack.unshift(23)
  state.entry = '15'
  await run('检查')
  state.stack[0] = 345
  state.entry = ''
  assert.deepEqual((await run('检查')).tutor, { stage: 'practice', hints: 3, outcome: 'hinted' })
})

test('暂停和退出不连接，恢复重读，追问只查手册，演示须完整的明确授权', async () => {
  const { state, run } = setup()
  await run('/tutor')
  await run('暂停')
  await run('下一步')
  assert.equal(state.connects, 1)
  state.entry = '12'
  assert.match((await run('/tutor resume')).answer, /编辑行里是 12/)
  assert.match((await run('为什么用 ENTER')).answer, /guide.pdf/)
  assert.equal(state.connects, 2)
  await run('请上机演示本题')
  state.entry = ''
  for (const intent of ['我不会', '下一步', '不要上机演示', '请上机演示本题并清栈']) await run(intent)
  assert.equal(state.demos, 0)
  const before = state.connects
  const demo = await run('请上机演示本题')
  assert.equal(state.demos, 1)
  assert.equal(state.connects, before + 2)
  assert.equal(demo.tutor.outcome, 'demonstrated')
  assert.deepEqual(demo.keys, ['multiply'])
  await run('退出教学')
  assert.equal(state.connects, before + 2)
})

test('无 ROM 不读栈，给出有出处的手册练习。模式、遮挡和对话框都不猜按键', async () => {
  const { state, run } = setup()
  state.status.romLoaded = false
  assert.match((await run('带我练')).answer, /无法观察.*ENTER.*guide.pdf p. 1-3/)
  assert.deepEqual(state.reads, ['get_status'])
  state.status.romLoaded = true
  state.screen = 'RAD XYZ DEC ALG\n{HOME}\n1: 73'
  assert.match((await run('下一步')).answer, /ALG.*MODE/)
  state.screen = 'CALCULATOR MODES\nOperating Mode… RPN\nF5: CANCL | F6: OK'
  assert.match((await run('下一步')).answer, /F5: CANCL/)
  state.unreadable = true
  assert.match((await run('检查')).answer, /看清屏幕/)
  state.status.keyboardPending = true
  const offset = state.reads.length
  assert.match((await run('下一步')).answer, /等屏幕稳定/)
  assert.ok(state.reads.slice(offset).every(name => name === 'get_status'))
})

test('快速连续提问丢弃迟到的提示，关闭迟到连接', async () => {
  const { state, params, tutor, run } = setup()
  await run('/tutor')
  const open = params.openCalculator
  let release!: () => void
  params.openCalculator = async () => {
    await new Promise<void>(resolve => { release = resolve })
    return open()
  }
  const stale = assert.rejects(tutor.run({ ...params, intent: '提示' }), { name: 'AbortError' })
  params.openCalculator = open
  state.stack.unshift(12)
  const next = await run('检查')
  assert.match(next.answer, /输入 34/)
  assert.equal(next.tutor.hints, 0)
  release()
  await stale
  await setImmediate()
  assert.equal(state.connects, state.closes)
})

test('两次采样之间用户已继续操作，仅依据随后稳定的画面提示', async () => {
  const { state, params, run } = setup()
  state.stack = []
  await run('/tutor')
  state.entry = '1234'
  const open = params.openCalculator
  params.openCalculator = async () => {
    const client = await open()
    const call = client.callTool
    client.callTool = async (name, args, signal) => {
      const result = await call(name, args, signal)
      if (name === 'read_stack') {
        state.entry = ''
        state.stack = [12]
      }
      return result
    }
    return client
  }
  const next = await run('检查')
  assert.match(next.answer, /输入 34/)
  assert.doesNotMatch(next.answer, /1234|⌫/)
})
