// Freeze the original words and first proposal only in this regression. Keep case recognition and answers out of the runtime.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { encodeCommand } from '../packages/mac50g-agent/dist/src/sequence/command.js'
import { encodeObject } from '../packages/mac50g-agent/dist/src/sequence/object.js'
import { withHost } from './host.mjs'
import { determinant, matrix, rank } from './sequence/rom-assertions.mjs'
import { bytes, edgeList, inspect, taps, turnOff } from './sequence/trial-device.mjs'

const intent = `请生成一个 5×5 的随机整数矩阵 A，计算它的行列式和秩。然后求 A 的转置矩阵，用转置矩阵乘以原矩阵得到 B，再计算 B 的行列式，验证它是否等于 A 的行列式的平方。

最后按以下顺序打印到打印机：
1. 原矩阵 A
2. A 的行列式
3. A 的秩
4. 矩阵 B
5. B 的行列式
整个过程中只能生成一次随机矩阵，每项只打印一份。计算结束后保留原矩阵 A 和矩阵 B 在栈上，不要破坏原有的栈数据，并告诉我验证结果。`
const commands = 'RANM PR1 DUP DET PR1 OVER RANK PR1 DROP DUP * SWAP DUP DUP TRAN SWAP * PR1 ROT OVER DET PR1 -'.split(' ')
const steps = [{ push: '{5 5}' }, ...commands.map(cmd => ({ cmd }))]
const tool = (name, args) => ({ kind: 'tool_calls', calls: [{ id: name, name, arguments: args }] })
const printed = rows => '[' + rows.map(row => '[ ' + row.join(' ') + ' ]').join('\r\n ') + ']'

// Only the scripted response is fixed. Cite actual intermediate steps because both determinants and the rank leave the stack.
function report(receipt, originalDepth) {
  const values = receipt.stack.levels.slice(0, -originalDepth).map(v => v.value)
  const prints = receipt.steps.filter(s => s.op.cmd === 'PR1').length
  const top = n => receipt.steps[n - 1].stack.levels[0].value
  const equal = top(12) === top(22) && values[0] === '0'
  const conclusion = equal ? '验证相等' : '未能验证相等'
  const checks = [
    { requirement: '只生成一次 A，求行列式与秩', status: 'met', evidence: ['s2.1', 's5.1', 's8.1'],
      finding: 'det(A) = {{s5.1}}，rank(A) = {{s8.1}}。' },
    { requirement: '计算 B = AᵀA，验证 det(B) 是否等于 det(A)²', status: equal ? 'met' : 'uncertain',
      evidence: ['s12.1', 's16.1', 's18.1', 's22.1', 'f1'], finding: conclusion + '，差值 {{f1}}。' },
    { requirement: '按要求依次打印五项，各一份', status: 'met', evidence: ['p1', 'p2', 'p3', 'p4', 'p5'],
      finding: '依次打印了 A、det(A)、rank(A)、B 和 det(B)。' },
    { requirement: '保留 A、B 和旧栈', status: 'met', evidence: ['f2', 'f3', 'preserved'],
      finding: '第 2 层是 B，第 3 层是 A，原有栈层保留。' },
  ]
  const answer = 'det(A) = {{s5.1}}，rank(A) = {{s8.1}}，det(B) = {{s22.1}}，det(A)² = {{s12.1}}，' +
    '差值 {{f1}}，' + conclusion + '。'
  return { values, prints, checks, answer }
}

test('24 steps from power-off preserve six old levels and verify one generation, two matrices, five prints, and the determinant difference', async t => {
  // Use six fixed objects without reading personal sessions. Distinguish the old matrix from this task's outputs.
  const old = ['1', '2', '3', '[[4 5] [6 7]]', '8', '9']
  await withHost(old.flatMap(v => encodeObject(v).keys), async (client, trace) => {
    const before = await inspect(client)
    assert.deepEqual(before.stack.levels.map(v => v.value), old.toReversed())
    assert.equal(before.paper.bytes, 0)
    await turnOff(client, old.length)
    const start = trace().length
    let approvals = 0, calls = 0
    const result = await runAssistant({
      intent, checkpoint: createCheckpoint(), openCalculator: async () => client, options: { maxIterations: 2 },
      provider: { name: 'script', async complete({ messages, tools }) {
        if (++calls === 1) {
          assert.ok(tools.some(t => t.name === 'execute_sequence'))
          return tool('execute_sequence', { steps })
        }
        assert.deepEqual(tools.map(t => t.name), ['finish_task'])
        const receipt = JSON.parse(messages.at(-1).content[0].text)
        assert.equal(receipt.status, 'completed')
        assert.equal(receipt.executed, 24)
        assert.deepEqual(receipt.steps.map(s => s.op), steps)
        for (const { stack } of receipt.steps) {
          assert.deepEqual(stack.levels.slice(-old.length).map(v => v.value), old.toReversed())
        }
        return tool('finish_task', report(receipt, old.length))
      } },
      sequenceReview: { async confirm(draft) {
        approvals++
        assert.equal(draft.intent, intent)
        assert.equal(draft.wake, true)
        assert.equal(draft.preservedDepth, old.length)
        assert.deepEqual(draft.operations, ['PUSH {5 5}', ...commands])
        const a = 'RANM({5 5})#1'
        const b = '*(TRAN(' + a + '), ' + a + ')'
        assert.deepEqual(draft.generations, [a])
        assert.deepEqual(draft.prints, [a, 'DET(' + a + ')', 'RANK(' + a + ')', b, 'DET(' + b + ')'])
        const state = await client.callTool('get_status', {})
        assert.equal(state.shutdown, true)
        assert.equal(state.inputLocked, false)
        assert.equal(trace().length, start)
        return true
      } },
    })
    assert.equal(result.verified, true, result.answer)
    assert.equal(result.completion, 'complete')
    assert.equal(approvals, 1)
    assert.equal(calls, 2)
    const keys = ['on', ...encodeObject('{5 5}').keys, ...commands.flatMap(cmd => encodeCommand(cmd).keys)]
    assert.deepEqual(edgeList(trace).slice(start), taps(keys))
    const after = await inspect(client)
    assert.equal(after.stack.depth, old.length + 3)
    assert.deepEqual(after.identities.slice(3), before.identities)
    const [difference, product, original] = after.stack.levels
    const a = matrix(original.value).map(row => row.map(BigInt))
    assert.equal(a.length, 5)
    assert.ok(a.every(row => row.length === 5 && row.every(n => n >= -9n && n <= 9n)))
    // Derive B independently from column products of the actual A. A zero on top cannot verify each element.
    const b = a.map((_, i) => a.map((_, j) => a.reduce((sum, row) => sum + row[i] * row[j], 0n)))
    assert.deepEqual(matrix(product.value), b.map(row => row.map(Number)))
    const detA = determinant(a), rankA = rank(a), detB = determinant(b)
    assert.equal(detB, detA * detA)
    assert.equal(difference.value, '0')
    assert.equal(result.checks[0].finding, 'det(A) = ' + detA + '，rank(A) = ' + rankA + '。')
    assert.equal(result.checks[1].finding, '验证相等，差值 0。')
    assert.ok(result.answer.includes('det(A) = ' + detA + '，rank(A) = ' + rankA + '，det(B) = ' + detB +
      '，det(A)² = ' + detA * detA + '，差值 0，验证相等。'), result.answer)
    const paper = [printed(a), detA, rankA, printed(b), detB].join('\r\n') + '\r\n'
    assert.deepEqual(bytes(after.paper), Buffer.from(paper))
    t.diagnostic('det(A) = ' + detA + ', rank(A) = ' + rankA + ', det(B) = ' + detB +
      ', difference 0, five prints totaling ' + after.paper.bytes + ' bytes, six original levels preserved.')
  })
})
