import assert from 'node:assert/strict'
import { CalculatorSession } from '../../packages/mac50g-agent/dist/src/calculator-session.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { withHost } from '../host.mjs'
import { fixture } from './preflight-fixtures.mjs'
import { matrix } from './rom-assertions.mjs'
import { bytes, edgeList, inspect, taps } from './trial-device.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'
import { cmd, conversation, limits, squareTrial, values } from './cross-turn.mjs'

const setup = ['seven', 'three', 'enter']
const print = level => ({ kind: 'object', target: { level } })

function rankTrial(n, keep) {
  const text = n + '×' + n
  const intent = '生成 ' + text + ' 随机整数矩阵，求秩' + (keep ? '，同时保留原矩阵。' : '。')
  const value = '{' + n + ' ' + n + '}'
  const inputs = [{ value, source: { kind: 'user', start: intent.indexOf(text), text } }]
  const generated = { cmd: 'RANM', args: [{ input: 1 }], generation: 1 }
  const goals = [{ cmd: 'RANK', args: [generated] }]
  if (keep) goals.push(generated)
  return {
    trial: { revision: 'rank-' + n, ready: true,
      task: { permit: { ...limits, intent, inputs, generations: ['RANM'] }, goals } },
    steps: [{ push: value }, cmd('RANM'), ...(keep ? [cmd('DUP')] : [])],
  }
}

function checkMatrix(value, n, rank) {
  const rows = matrix(value)
  assert.equal(rows.length, n)
  assert.ok(rows.every(row => row.length === n && row.every(x => Number.isInteger(x) && -9 <= x && x <= 9)))
  // 对原始样本独立消元，矩阵可能不满秩。纸带只核对逻辑行的真实 CR LF，不依赖显示折行。
  const expected = String(rank(rows.map(row => row.map(BigInt))))
  const printed = '[' + rows.map(row => '[ ' + row.join(' ') + ' ]').join('\r\n ') + ']\r\n'
  return { expected, printed }
}

export async function stopAndPrint(t, rank) {
  await withHost(setup, async (client, edges) => {
    const { trial, steps } = rankTrial(10, true)
    const { checkpoint, turn } = conversation(client, edges)
    const base = await inspect(client)
    const stopped = await turn(trial, { steps, cancel: true })
    assert.equal(checkpoint.snapshot().completed, 3)
    const [original] = values(stopped)
    assert.deepEqual(values(stopped), [original, original, '73'])
    const { expected, printed } = checkMatrix(original, 10, rank)
    const complete = await turn(trial, { resume: true, steps: [cmd('RANK')], claim: [expected, original] })
    assert.equal(checkpoint.snapshot().completed, 4)
    assert.deepEqual(values(complete), [expected, original, '73'])
    assert.deepEqual(complete.identities.slice(1), [stopped.identities[0], base.identities[0]])
    assert.deepEqual(complete.paper, base.paper)

    // 新题对仍在原位的两个对象单独签发只读许可。旧题的 RANM 许可不能跟随引用转移。
    const stack = complete.identities.slice(0, 2).map((identity, i) => ({ level: i + 1, identity, access: 'read' }))
    const intent = '请按矩阵、秩的顺序各打印一次，结束后保留之前的层序。'
    const printing = { revision: 'print-matrix-rank', ready: true, reference: trial.revision,
      task: { permit: { ...limits, intent, stack, inputs: [], prints: [print(2), print(1)] }, goals: [] } }
    const lost = await turn(printing, { steps: ['SWAP', 'PR1', 'SWAP', 'PR1'].map(cmd), lose: true })
    assert.deepEqual(lost.identities, complete.identities)
    assert.deepEqual(bytes(lost.paper), Buffer.concat([bytes(base.paper), Buffer.from(printed + expected + '\r\n')]))
    await turn(printing, { resume: true, claim: [], prints: 2 })
    assert.equal(checkpoint.snapshot().completed, 4)
    await turn(printing, { resume: true })
    t.diagnostic('停止后只发 RANK。100 个元素和秩 ' + expected + ' 按序各打印一次，末份丢包后无新增边沿。')
  })
}

export async function recoverReceipt(t, rank) {
  await withHost(setup, async (client, edges) => {
    const { trial, steps } = rankTrial(3, false)
    const { checkpoint, turn } = conversation(client, edges)
    const base = await inspect(client)
    const lost = await turn(trial, { steps, lose: true })
    assert.equal(checkpoint.snapshot().completed, 1)
    const { expected } = checkMatrix(values(lost)[0], 3, rank)
    const complete = await turn(trial, { resume: true, steps: [cmd('RANK')], claim: [expected] })
    assert.equal(checkpoint.snapshot().completed, 3)
    assert.deepEqual(values(complete), [expected, '73'])
    assert.equal(complete.identities[1], base.identities[0])
    assert.deepEqual(complete.paper, base.paper)
    await turn(trial, { resume: true })
    await inspect(client, true)

    // 第一份打印已生效。只允许继续剩余计算和第二份打印，整题最终声明须包含已核实的第一份。
    const ordered = sequenceTrial(12)
    const proposal = fixture(12).steps
    const first = await turn(ordered, { steps: proposal.slice(0, 4), lose: true })
    assert.deepEqual(values(first), ['289', '17', '73'])
    assert.deepEqual(bytes(first.paper), Buffer.from('289\r\n'))
    const last = await turn(ordered, { resume: true, steps: proposal.slice(4), claim: ['4913', '289'], prints: 2 })
    assert.equal(checkpoint.snapshot().completed, proposal.length)
    assert.deepEqual(values(last), ['4913', '289', '73'])
    assert.deepEqual(last.identities.slice(1), [first.identities[0], base.identities[0]])
    assert.deepEqual(bytes(last.paper), Buffer.from('289\r\n4913\r\n'))
    await turn(ordered, { resume: true })
    t.diagnostic('RANM 与首份 PR1 丢包后分别只继续求秩、求立方并打印第二份。')
  })
}

export async function sameValueReplacement() {
  await withHost(setup, async (client, edges) => {
    const trial = squareTrial('same-value')
    const { turn } = conversation(client, edges)
    const prior = await turn(trial, { steps: [{ push: '73' }] })
    assert.deepEqual(values(prior), ['73', '73'])
    const session = new CalculatorSession(client)
    const offset = edgeList(edges).length
    const keys = ['backspace', ...setup]
    await session.lock(30_000)
    try {
      const result = await session.tools.callTool('press_keys', {
        keys, sessionID: prior.device.sessionID, intervalMs: 240, holdMs: 60,
      })
      assert.deepEqual(result.accepted, keys)
      // 宿主回执只证明按键入队，不能提前释放锁把未处理的人工按键取消掉。
      const stable = await readSequenceSnapshot(session.tools, { sessionID: prior.device.sessionID })
      assert.equal(stable.issue, undefined)
      assert.equal(stable.device.inputRevision, prior.device.inputRevision + keys.length)
    } finally {
      await session.close()
    }
    // 人工删除再录入，逐层原始内容和屏幕完全相同，仍须按真实输入版本排除旧任务。
    const next = await inspect(client)
    assert.deepEqual(edgeList(edges).slice(offset), taps(keys))
    assert.equal(next.device.sessionID, prior.device.sessionID)
    assert.equal(next.device.inputRevision, prior.device.inputRevision + keys.length)
    assert.deepEqual(next.identities, prior.identities)
    assert.deepEqual(next.frame.pixels, prior.frame.pixels)
    assert.deepEqual(next.paper, prior.paper)
    await turn(trial, { resume: true })
  })
}
