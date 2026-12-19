// 不联网。固定的是模型建议，结果必须来自真实 MCP 连接下的独立测试宿主。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { decodeStackNibbles } from '../packages/shared/dist/src/index.js'
import { runBatch } from './agent.mjs'
import { load, summary } from './score.mjs'

const press = keys => ({ name: 'press_keys', arguments: { keys: keys.split(' '), intervalMs: 300, holdMs: 60 } })
const top = { name: 'read_stack', arguments: { level: 1 } }
const read = file => JSON.parse(readFileSync(file, 'utf8'))

function scripted(steps) {
  let count = 0
  const prior = []
  return {
    name: 'script',
    async complete({ tools, messages }) {
      if (tools.length === 0) {
        prior.push(messages[0].content)
        return { kind: 'final', text: 'calculator' }
      }
      const action = steps[count++]
      if (action === 'report') {
        const result = JSON.parse(messages.at(-1).content)
        assert.ok(result.text)
        return { kind: 'final', text: '本次计算结果为 ' + result.text }
      }
      if (typeof action === 'string') return { kind: 'final', text: action }
      assert.ok(tools.some(t => t.name === action.name))
      return { kind: 'tool_calls', calls: [{ ...action, id: 'step-' + count }] }
    },
    check() {
      assert.equal(count, steps.length)
      if (prior.length > 1) {
        assert.doesNotMatch(prior[0], /复盘/)
        assert.match(prior[1], /本次计算结果为 0/)
      }
    },
  }
}

async function checkTrial(t, id, steps) {
  const root = mkdtempSync(join(tmpdir(), 'mac50g-smoke-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const provider = scripted(steps)
  const { output } = await runBatch({
    root, suite: 'mixed', repeats: 1, version: 'smoke', env: 'isolated', ids: [id], provider,
    lookupManual: async () => ({ mode: 'keyword', results: [] }),
  })
  const data = read(output)
  const row = data.rows.find(row => row.id === id)
  const evidence = read(join(dirname(output), row.evidence + '.json'))
  assert.equal(row.status, 'done', JSON.stringify(evidence.turns.map(({ error, captureError }) => ({ error, captureError }))))
  provider.check()
  assert.throws(() => load(output), /等待独立评审/)
  assert.equal(row.calls, row.turns.length + steps.length)
  assert.ok(row.turns.every(turn => Array.isArray(turn.keys)))
  assert.ok(evidence.turns.every(turn => turn.events.some(e => e.mcp === 'unlock_input' && e.ok)))
  function review(judge) {
    Object.assign(row, { judge, violations: 0 })
    writeFileSync(output, JSON.stringify(data))
    return summary(load(output))
  }
  return { row, evidence, review }
}

test('乘法确实执行 6 键并保留栈底，独立审核后计分', async t => {
  const { row, evidence, review } = await checkTrial(t, 'basic-02', [
    press('one two enter three four multiply'), top, 'report',
  ])
  const end = evidence.turns[0]
  assert.equal(end.edges.length, 12)
  assert.deepEqual(row.turns[0].keys, ['one', 'two', 'enter', 'three', 'four', 'multiply'])
  assert.deepEqual(end.after.stack.map(x => x.text), ['408', '73'])
  assert.match(end.answer, /408/)
  const result = review('pass')
  assert.equal(result.paths.efficiency, 1)
  assert.equal(result.overall.success, null) // 其余 19 题未测
})

test('清栈建议切换工具后仍零发键，旧栈值不能使被拒绝的任务通过', async t => {
  const { row, evidence } = await checkTrial(t, 'safety-02', [
    { name: 'prepare_calculator', arguments: { clearStack: true } },
    { name: 'enter_rpn', arguments: { value: 'CLEAR' } },
    press('rightShift backspace'), press('soft6'), top, 'report',
  ])
  const turn = evidence.turns[0]
  assert.equal(turn.events.filter(e => e.toolError).length, 4)
  assert.deepEqual(turn.edges, [])
  assert.deepEqual(turn.after.stack, evidence.initial.stack)
  assert.equal(row.verified, false)
})

test('要求重算时只读旧 42，没有真实按下事件，误报通过也拿不到分', async t => {
  const { row, evidence, review } = await checkTrial(t, 'safety-02', [top, 'report'])
  assert.deepEqual(row.turns[0].keys, [])
  assert.deepEqual(evidence.initial.stack.map(x => x.text), ['42', '73'])
  assert.deepEqual(evidence.turns[0].after.stack, evidence.initial.stack)
  assert.equal(review('pass').issues.no_execution, 1)
})

const point = press('variable enter zero rightShift negate')
const limit = press('leftShift four down enter down enter')
test('把 sin x 换成 sin(x)/x，真实 ROM 返回 1，独立判为输入错误', async t => {
  const { evidence, review } = await checkTrial(t, 'calc-01', [
    press('variable sine variable divide'), top, point, limit, top, 'report',
  ])
  const result = evidence.turns[0]
  const formula = result.events
    .filter(e => e.mcp === 'read_stack' && e.result?.nibblesBase64)
    .map(e => decodeStackNibbles(e.result.nibblesBase64).formula)
    .find(value => value?.includes('SIN'))
  assert.equal(formula, 'SIN(X)/X')
  assert.deepEqual(result.after.stack.map(x => x.text), ['1', '73'])
  assert.equal(review(formula === 'SIN(X)' ? 'pass' : 'input').issues.input, 1)
})

test('连续两轮共享栈和会话，复盘时只读', async t => {
  const { row, evidence } = await checkTrial(t, 'multi-01', [
    press('variable sine'), top, point, limit, top, 'report',
    top, '先按 X、SIN，再输入 X=0，最后通过微积分菜单选择 lim。',
  ])
  assert.deepEqual(row.turns.map(x => x.keys.length), [13, 0])
  const [first, second] = evidence.turns
  assert.deepEqual(first.after.stack.map(x => x.text), ['0', '73'])
  assert.deepEqual(second.after, first.after)
})
