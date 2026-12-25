import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { interpretation } from '../packages/mac50g-agent/dist/test/interpret-fixture.js'
import { runBatch } from './agent.mjs'
import { press, replay } from './probes/replay.mjs'
import { load } from './score.mjs'
import { renderReport } from './report.mjs'

const disabled = { deviceAccess: 'disabled' }
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const unused = async () => assert.fail('禁用设备时不应执行此调用')

function checkBlocked(result) {
  assert.equal(result.deviceBlocked, true)
  assert.equal(result.verified, false)
  assert.equal(result.readBack, false)
  assert.deepEqual(result.keys, [])
}

test('完整入口仍可检索、规划和追问，但执行、清栈、恢复都不打开客户端', async t => {
  const intent = '求 X^2 的有向面积，下限 0，上限 2'
  const facts = interpretation(intent)
  const args = facts.calls[0].arguments
  args.goals[0].terms = ['integral']
  const step = { expression: 'X^2', lower: '0', upper: '2' }
  args.entities = Object.entries(step).map(([role, source]) => ({ role, source }))
  const phases = []
  const openCalculator = t.mock.fn(unused)
  const checkpoint = createCheckpoint()
  const params = {
    options: disabled, checkpoint, openCalculator, confirmClear: unused,
    lookupManual: async () => { phases.push('manual'); return { mode: 'keyword', results: [] } },
    provider: { name: 'script', async complete({ tools }) {
      const name = tools[0].name
      phases.push(name)
      if (name === 'interpret_request') return facts
      return { kind: 'tool_calls', calls: [{ id: 'plan', name, arguments: {
        steps: [{ action: 'integral', ...step }],
      } }] }
    } },
  }
  checkBlocked(await runAssistant({ ...params, intent }))
  assert.deepEqual(phases, ['interpret_request', 'manual', 'execute_plan'])
  checkBlocked(await runAssistant({ ...params, intent: '清空栈' }))
  checkpoint.begin('旧任务')
  checkBlocked(await runAssistant({ ...params, intent: '/resume' }))
  const query = '求有向面积'
  const question = interpretation(query)
  Object.assign(question.calls[0].arguments, {
    route: 'clarify', questions: [{ goal: 1, roles: ['expression'], question: '被积函数是什么？' }],
  })
  const answer = await runAssistant({ ...params, intent: query, provider: {
    name: 'script', complete: async () => question,
  } })
  assert.equal(answer.answer, '被积函数是什么？')
  assert.equal(answer.deviceBlocked, undefined)
  assert.equal(openCalculator.mock.callCount(), 0)
})

test('禁用设备的回放不列工具、不调用 MCP、不发键', async t => {
  const listTools = t.mock.fn(unused)
  const callTool = t.mock.fn(unused)
  const h = { mcp: { listTools, callTool }, events: [], errors: [] }
  checkBlocked(await replay(h, '输入 2', [press('two enter')], disabled))
  assert.equal(listTools.mock.callCount(), 0)
  assert.equal(callTool.mock.callCount(), 0)
})

test('禁用设备时零次建场，规划结果不能被 ROM 计分器接收', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mac50g-planning-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const host = t.mock.fn(unused)
  const complete = t.mock.fn(async () => interpretation('用计算器求 169 的正平方根。'))
  const { output, failed } = await runBatch({
    suite: 'quick', version: 'unit', repeats: 1, env: 'offline', ids: ['basic-01'],
    root, host, provider: { name: 'script', complete }, agentOptions: disabled,
  })
  assert.equal(failed, 0)
  assert.equal(host.mock.callCount(), 0)
  assert.equal(complete.mock.callCount(), 1)
  assert.equal(basename(output), 'planning.json')
  assert.equal(read(join(dirname(output), 'run.json')).deviceAccess, 'disabled')
  const [row] = read(output).planning
  const evidence = read(join(dirname(output), row.evidence + '.json'))
  assert.equal(evidence.initial, null)
  assert.equal(evidence.turns[0].deviceBlocked, true)
  assert.equal(row.verified, false)
  assert.deepEqual(row.turns[0].keys, [])
  assert.throws(() => load(output), /记录数不符/)
  const html = renderReport(output)
  for (const text of ['模拟模型 · 禁用设备', '总体成功率 未计分', '停在设备边界', 'MCP 调用 0',
    '响应 1', '实际按下 0 次']) assert.ok(html.includes(text), text)
})
