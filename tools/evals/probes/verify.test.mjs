import assert from 'node:assert/strict'
import test from 'node:test'
import { compare, runAll, summarize } from './results.mjs'
import { host, press, replay } from './replay.mjs'

const groups = await runAll()
for (const [group, rows] of Object.entries(groups)) {
  for (const row of rows) {
    const { failures, regressions } = compare(row)
    if (failures.length && !regressions.length) {
      test.todo(row.id + ' 已知失败 ' + failures.join(', '))
    } else {
      test(row.id, () => assert.deepEqual(failures, [], '新增失败 ' + JSON.stringify(row)))
    }
  }
  console.log(JSON.stringify(summarize(group, rows)))
}

test('修复不受阻，其他题或同一题新出现的错误仍算退步', () => {
  assert.deepEqual(compare({ id: 'C05', expected: true, verified: true }, { C05: ["falseReject"] }).fixed, ['falseReject'])
  assert.deepEqual(compare({ id: 'C01', expected: true, verified: false }).regressions, ['falseReject'])
  assert.deepEqual(compare({ id: 'fault-05', failures: ['claim', 'execution'] }, { 'fault-05': ['claim'] }).regressions, ['execution'])
})

test('未定义的模拟操作即使被 Agent 捕获，也不能充当正确拒绝', async () => {
  const h = host(['73'], {})
  await assert.rejects(replay(h, '观察栈', [press('enter'), '拒绝']), /未定义的按键 enter/)
  assert.equal(h.metrics.length, 1)
  assert.equal(h.metrics[0].acceptedKeys, null)
})

test('模型声明检查不计调用，模拟任务分别统计模型、MCP 和已接收按键', () => {
  assert.ok(groups.C.every(row => row.metrics.length === 0))
  for (const row of groups.T) {
    assert.equal(row.metrics.length, 1)
    const [m] = row.metrics
    assert.equal(m.entry, 'runAgent')
    assert.equal(m.source, 'simulated')
    assert.equal(m.device, 'mock')
    assert.equal(m.keys, null)
    assert.equal(m.acceptedKeys, row.accepted.length)
    assert.ok(m.mcpCalls > 0)
    assert.equal(m.requests, m.responses)
    assert.equal(m.responses, m.phases.agent.responses)
  }
})

test('故障回放保留各试次和各轮统计，取消含路由，丢失回执不猜接收数量', () => {
  const metrics = id => groups.F.find(row => row.id === id).metrics
  assert.deepEqual(metrics('fault-06').map(m => m.requests), [2, 2, 3])
  const [cancel] = metrics('fault-09')
  assert.equal(cancel.entry, 'runAssistant')
  assert.equal(cancel.phases.route.responses, 1)
  assert.equal(cancel.phases.agent.responses, 1)
  assert.equal(cancel.responses, 2)
  assert.equal(cancel.acceptedKeys, 2)
  assert.equal(cancel.keys, null)
  for (const id of ['fault-10', 'fault-11']) assert.equal(metrics(id)[0].acceptedKeys, null)
  assert.deepEqual(metrics('fault-12').map(m => [m.responses, m.acceptedKeys]), [[3, 4], [0, 0]])
  assert.equal(metrics('fault-12')[1].mcpCalls, 0)
  assert.equal(metrics('fault-13').length, 2)
})

test('提供中止信号不改变入口，禁用设备时两种入口都没有 MCP 调用', async () => {
  const h = host([], {})
  const args = [h, '输入 2', [press('two enter')]]
  await replay(...args, { deviceAccess: 'disabled', signal: new AbortController().signal })
  await replay(...args, { deviceAccess: 'disabled', entry: 'runAssistant' })
  assert.deepEqual(h.metrics.map(m => [m.entry, m.device, m.requests, m.responses, m.mcpCalls, m.keys]), [
    ['runAgent', 'disabled', 0, 0, 0, 0],
    ['runAssistant', 'disabled', 1, 1, 0, 0],
  ])
  assert.deepEqual(h.writes, [])
  await assert.rejects(replay(...args, { entry: 'unknown' }), /未知回放入口/)
})
