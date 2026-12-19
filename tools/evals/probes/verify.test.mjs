import assert from 'node:assert/strict'
import test from 'node:test'
import { compare, runAll, summarize } from './results.mjs'
import { host, press, replay } from './replay.mjs'

for (const [group, rows] of Object.entries(await runAll())) {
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
})
