// 先编译 AgentEvaluationHostTests、MCP 和 Agent，再单独运行 node --test tools/evals/sequence/readback.smoke.mjs。
// 整组只使用一个隔离 Swift 宿主。固定键序来自离线提案，无需模型、用户计算器或个人存档。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { decodeStackObject } from '../../packages/shared/dist/src/index.js'
import { CalculatorSession } from '../../packages/mac50g-agent/dist/src/calculator-session.js'
import { matrixRows } from '../../packages/mac50g-agent/dist/src/planning/matrix-literal.js'
import { startEvidence } from '../../packages/mac50g-agent/dist/src/sequence/evidence.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { sequenceRecordSchema } from '../../packages/mac50g-agent/dist/src/sequence/result.js'
import { withHost } from '../host.mjs'
import { cases, expectedStack, initial } from './cases.mjs'
import { fixture, scene } from './preflight-fixtures.mjs'

const bytes = obj => Buffer.byteLength(JSON.stringify(obj))
const matrix = text => matrixRows(text).map(row => row.map(Number))
const softkeys = ['EDIT', 'VIEW', 'RCL', 'STO►', 'PURGE', 'CLEAR']

function verifyFinal(task, stack, generated) {
  // 随机题用该步刚生成的实际矩阵独立算行列式和秩。同一宿主内随机状态会跨题推进。
  const expected = expectedStack(task, generated)
  assert.ok(expected, task.id + ' 随机矩阵尺寸或元素错误')
  assert.equal(stack.depth, expected.length + 1, task.id)
  expected.forEach((wanted, i) => {
    const { type, value } = stack.levels[expected.length - 1 - i]
    const label = task.id + ' 第 ' + (expected.length - i) + ' 层'
    if (Array.isArray(wanted)) {
      assert.equal(type, 'matrix', label)
      assert.deepEqual(matrix(value), wanted, label)
    } else if (wanted.list) {
      assert.equal(type, 'list', label)
      assert.equal(value, '{' + wanted.list.join(' ') + '}', label)
    } else if (wanted.complex) {
      assert.equal(type, 'complex', label)
      assert.equal(value, '(' + wanted.complex.join(',') + ')', label)
    } else if (wanted.algebraic) {
      assert.equal(type, 'algebraic', label)
      assert.equal(value, "'" + wanted.algebraic + "'", label)
    } else if (Number.isInteger(wanted)) {
      assert.equal(type, 'integer', label)
      assert.equal(value, String(wanted), label)
    } else {
      assert.equal(type, 'real', label)
      assert.ok(Math.abs(Number(value) - wanted) <= 1e-10, label)
    }
  })
}

test('隔离 ROM 16 题逐步核对原始对象、LCD、纸带、按键矩阵和结果协议', async t => {
  await withHost([], async (client, edges) => {
    const session = new CalculatorSession(client)
    const expectedEdges = []
    let steps = 0, layers = 0, prints = 0, jsonBytes = 0, pngBytes = 0, maxReply = 0
    await session.lock(400_000)
    try {
      const tools = session.tools
      async function sample(label, keys = []) {
        if (keys.length) {
          const receipt = await tools.callTool('press_keys', { keys, holdMs: 60, intervalMs: 180 })
          assert.deepEqual(receipt.accepted, keys, label)
          assert.ok(!receipt.cancelled, label)
          for (const key of keys) expectedEdges.push('>' + key, '<' + key)
        }
        // 旁路留存最后一次完整采样。对照原始层、纸带和帧，防止只检查整理后的返回值。
        let raw
        const snapshot = await readSequenceSnapshot({ callTool: async (...args) => {
          const result = await tools.callTool(...args)
          if (args[0] === 'read_stack_snapshot') raw = result
          return result
        } }, { timeoutMs: 8500, intervalMs: 70 })
        assert.equal(snapshot.issue, undefined, label + ' ' + (snapshot.issue ?? ''))
        assert.equal(snapshot.stack.depth, raw.depth, label)
        assert.equal(raw.levels.length, raw.depth, label)
        const objects = raw.levels.map(({ level, nibbleCount, nibblesBase64 }, index) => {
          const data = Buffer.from(nibblesBase64, 'base64')
          assert.equal(data.length, nibbleCount, label)
          assert.equal(level, index + 1, label)
          assert.equal(snapshot.identities[index], createHash('sha256').update(data).digest('hex'), label)
          const decoded = decodeStackObject(nibblesBase64)
          assert.ok(decoded, label + ' 未解码层 ' + level)
          assert.deepEqual(snapshot.stack.levels[index], { level, ...decoded }, label)
          return nibblesBase64
        })
        const { text, softkeys: keysRead } = snapshot.frame.display
        assert.equal(text.split('\n')[0], initial.header, label)
        assert.deepEqual(keysRead, softkeys, label)
        assert.equal(raw.display.text, text + '\n' + softkeys.map((s, i) => 'F' + (i + 1) + ': ' + s).join(' | '), label)
        assert.equal(snapshot.frame.pixels.toString('base64'), raw.display.pixelsBase64, label)
        assert.equal(snapshot.frame.lcd.data, raw.display.pngBase64, label)
        assert.deepEqual(snapshot.paper, raw.printer, label)
        assert.equal(snapshot.paper.graphicsLineCount, 0, label)
        return { snapshot, objects, paper: Buffer.from(snapshot.paper.rawBase64, 'base64') }
      }

      const empty = await sample('开机')
      assert.deepEqual(empty.snapshot.stack, { depth: 0, levels: [] })
      assert.equal(empty.paper.length, 0)
      const anchor = await sample('旧栈底', ['seven', 'three', 'enter'])
      assert.deepEqual(anchor.snapshot.stack, scene.stack)
      assert.deepEqual(anchor.paper, empty.paper)
      let current = anchor
      for (const [i, task] of cases.entries()) {
        const { steps: proposal, permit } = fixture(i)
        const input = { steps: proposal }
        const start = current
        const plan = preflightSequence(input, permit,
          { ...scene, stack: start.snapshot.stack, identities: start.snapshot.identities })
        assert.ok(plan.steps, task.id + ' ' + plan.result?.error?.message)
        const evidence = startEvidence(plan, start.snapshot)
        assert.ok('record' in evidence, task.id + ' ' + evidence.result?.error?.message)
        const known = new Map(), stacks = []
        let generated, reply
        for (const step of plan.steps) {
          const label = task.id + ' 第 ' + step.step + ' 步'
          const previous = current
          current = await sample(label, step.keys)
          assert.equal(current.objects.length, step.expected.length, label)
          assert.equal(current.objects.at(-1), anchor.objects[0], label)
          step.expected.forEach((ref, j) => {
            if (!known.has(ref)) known.set(ref, current.objects[j])
            assert.equal(current.objects[j], known.get(ref), label)
          })
          assert.equal(current.snapshot.paper.paperID, anchor.snapshot.paper.paperID, label)
          assert.deepEqual(current.paper.subarray(0, previous.paper.length), previous.paper, label)
          assert.equal(current.paper.length > previous.paper.length, !!step.print, label)
          if (step.print) prints++
          if (step.op.cmd === 'RANM') generated = matrix(current.snapshot.stack.levels[0].value)
          stacks.push(current.snapshot.stack)
          steps++
          layers += current.objects.length
          reply = evidence.record(current.snapshot)
          if (step.step < proposal.length) assert.ok(!reply, label + ' ' + reply?.result?.error?.message)
        }

        assert.equal(reply?.result.status, 'completed', task.id + ' ' + reply?.result.error?.message)
        sequenceRecordSchema.parse({ input, reply })
        assert.deepEqual(reply.result.steps.map(s => s.stack), stacks, task.id)
        assert.deepEqual(reply.result.stack, current.snapshot.stack, task.id)
        assert.deepEqual(reply.result.display, current.snapshot.frame.display, task.id)
        assert.deepEqual(reply.lcd, current.snapshot.frame.lcd, task.id)
        // 本组只有 ASCII 文本 PR1。直接从题首字节位置截取，历史纸带不能混入本题。
        const delta = current.paper.subarray(start.paper.length)
        assert.deepEqual(reply.result.printer, {
          available: true, bytes: delta.length, text: delta.toString('ascii').replace(/\r\n$/, '').replaceAll('\r\n', '\n'),
        }, task.id)
        verifyFinal(task, reply.result.stack, generated)
        jsonBytes += bytes(reply.result)
        pngBytes += Buffer.byteLength(reply.lcd.data, 'base64')
        maxReply = Math.max(maxReply, bytes(reply))

        // 连续退格可能被设备合并。每次只丢弃一个已核实的新对象，逐层检查剩余原始数据。
        while (current.objects.length > 1) {
          const previous = current
          current = await sample(task.id + ' 还原', ['backspace'])
          assert.deepEqual(current.objects, previous.objects.slice(1), task.id)
          assert.deepEqual(current.snapshot.paper, previous.snapshot.paper, task.id)
        }
        assert.deepEqual(current.snapshot.stack, scene.stack, task.id)
        assert.deepEqual(edges().map(({ key, down }) => (down ? '>' : '<') + key), expectedEdges, task.id)
      }
      assert.deepEqual([cases.length, steps, layers, prints], [16, 76, 205, 7])
      t.diagnostic('16 题 ' + steps + ' 步，' + layers + ' 层，' + prints + ' 次打印，共 ' +
        current.paper.length + ' 字节纸带，含建栈和还原共 ' + expectedEdges.length + ' 个按键边沿')
      t.diagnostic('结果 JSON 共 ' + jsonBytes + ' 字节，原始 PNG 共 ' + pngBytes +
        ' 字节，含 base64 附件的单题回包最大 ' + maxReply + ' 字节')
    } finally {
      await session.close()
    }
  })
})
