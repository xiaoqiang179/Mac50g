import assert from 'node:assert/strict'
import test from 'node:test'
import { withHost } from '../host.mjs'
import { CalculatorSession } from '../../packages/mac50g-agent/dist/src/calculator-session.js'
import { encodeObject } from '../../packages/mac50g-agent/dist/src/sequence/object.js'
import { encodeCommand } from '../../packages/mac50g-agent/dist/src/sequence/command.js'
import { MAX_SEQUENCE_STEPS, parseLiteral } from '../../packages/mac50g-agent/dist/src/sequence/input.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { paperDelta, verifyPaperStep } from '../../packages/mac50g-agent/dist/src/sequence/paper.js'
import { MAX_RESULT_BYTES, startEvidence } from '../../packages/mac50g-agent/dist/src/sequence/evidence.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { scene } from './preflight-fixtures.mjs'

const size = obj => Buffer.byteLength(JSON.stringify(obj))
const cmd = name => encodeCommand(name).keys
const push = text => encodeObject(text).keys

test('the isolated ROM distinguishes same-depth changes, repeated prints, printed frames, deep stacks, large matrices, and dialogs', async t => {
  await withHost([], async (client, edges) => {
    const session = new CalculatorSession(client)
    await session.lock(180000)
    try {
      const host = session.tools
      async function read(keys, issue) {
        const receipt = await host.callTool('press_keys', { keys, holdMs: 60, intervalMs: 180 })
        assert.deepEqual(receipt.accepted, keys)
        assert.ok(!receipt.cancelled)
        const observation = await readSequenceSnapshot(host, { timeoutMs: 12000, intervalMs: 80 })
        assert.equal(observation.issue, issue, JSON.stringify(observation.frame?.display))
        const count = edges().length
        // A snapshot must not consume keys or paper. Sample again to check object count and the same physical frame.
        const raw = await host.callTool('read_stack_snapshot', {})
        assert.equal(edges().length, count)
        assert.equal(raw.printer.rawBase64, observation.paper.rawBase64)
        if (!issue) {
          assert.equal(raw.depth, observation.stack.depth)
          assert.equal(raw.display.pixelsBase64, observation.frame.pixels.toString('base64'))
        }
        return observation
      }

      const a = await read(push('73'))
      const b = await read(push('42'))
      const first = await read(cmd('PR1'))
      const second = await read(cmd('PR1'))
      for (const [start, end] of [[b, first], [first, second]]) {
        assert.deepEqual(end.identities, b.identities)
        assert.deepEqual(verifyPaperStep(start.paper, end.paper, 'PR1', b.stack),
          { verified: true, delta: { available: true, bytes: 4, text: '42' } })
      }
      assert.deepEqual(paperDelta(a.paper, second.paper), { available: true, bytes: 8, text: '42\n42' })
      const swapped = await read(cmd('SWAP'))
      assert.deepEqual(swapped.identities, [...b.identities].reverse())
      assert.deepEqual(swapped.stack.levels.map(l => l.value), ['73', '42'])
      const whole = await read(cmd('PRST'))
      assert.equal(verifyPaperStep(swapped.paper, whole.paper, 'PRST', swapped.stack).verified, true)

      // Split the sequence only on this isolated device to identify the printed frame. This cannot authorize a different screen print.
      const print = cmd('PRLCD')
      const entering = await read(print.slice(0, -1), 'not_main_stack')
      assert.equal(entering.stack, null)
      const printed = await read(print.slice(-1))
      assert.deepEqual(printed.identities, whole.identities)
      const graphics = pixels => verifyPaperStep(whole.paper, printed.paper, 'PRLCD', whole.stack, pixels)
      assert.equal(graphics(whole.frame.pixels).verified, false)
      assert.equal(graphics(entering.frame.pixels).verified, true)
      assert.equal(graphics(entering.frame.pixels).delta.bytes, 1350)

      // The main screen shows only part of the matrix. Read back all 256 entries and the old levels below the LCD.
      const shape = await read(push('{16 16}'))
      const large = await read(cmd('RANM'))
      assert.deepEqual(large.identities.slice(1), shape.identities.slice(1))
      const matrix = large.stack.levels[0]
      assert.equal(matrix.type, 'matrix')
      const rows = parseLiteral(matrix.value).rows
      assert.equal(rows.length, 16)
      assert.ok(rows.every(row => row.length === 16 && row.every(s => /^-?\d$/.test(s))))
      const deep = await read(Array.from({ length: 12 }, () => push('1')).flat())
      assert.equal(deep.stack.depth, 15)
      assert.deepEqual(deep.identities.slice(12), large.identities)
      assert.ok(deep.stack.levels.slice(0, 12).every(l => l.value === '1'))
      assert.deepEqual(deep.paper, printed.paper)
      for (const [name, value] of [['16×16 matrix', large], ['15-level stack with a matrix', deep]]) {
        t.diagnostic(name + ', full stack JSON ' + size(value.stack) + ' bytes, PNG ' +
          Buffer.byteLength(value.frame.lcd.data, 'base64') + ' bytes, Base64 ' + value.frame.lcd.data.length + ' bytes')
      }
      const popup = await read(['mode'], 'not_main_stack')
      assert.equal(popup.stack, null)
      assert.match(popup.frame.display.text, /CALCULATOR MODES/)
    } finally {
      await session.close()
    }
  })
})

test('the isolated ROM preserves the matrix at every level for 24 steps and stops before the first copy if the trace would exceed its budget', async t => {
  await withHost(push('73'), async (client, edges) => {
    const session = new CalculatorSession(client)
    await session.lock(180000)
    try {
      const host = session.tools
      const snapshot = () => readSequenceSnapshot(host, { timeoutMs: 12000, intervalMs: 80 })
      const anchor = await snapshot()
      assert.deepEqual(anchor.stack, scene.stack)
      for (const n of [5, 16]) {
        const value = '{' + n + ' ' + n + '}'
        const text = n + '×' + n
        const steps = [{ push: value }, { cmd: 'RANM' },
          ...Array.from({ length: MAX_SEQUENCE_STEPS - 2 }, () => ({ cmd: 'DUP' }))]
        const plan = preflightSequence({ steps }, {
          intent: '生成一个 ' + text + ' 随机矩阵，然后复制 22 次。',
          inputs: [{ value }],
          generations: ['RANM'], maxDepth: 32, maxKeys: 256, maxElements: 256,
        }, { ...scene, identities: anchor.identities })
        assert.ok('steps' in plan)
        const evidence = startEvidence(plan, anchor)
        assert.ok('record' in evidence)
        const expected = []
        const offset = edges().length
        let reply, matrixID
        for (const step of plan.steps) {
          const receipt = await host.callTool('press_keys', { keys: step.keys, holdMs: 60, intervalMs: 180 })
          assert.deepEqual(receipt.accepted, step.keys)
          expected.push(...step.keys.flatMap(key => ['>' + key, '<' + key]))
          const current = await snapshot()
          assert.equal(current.issue, undefined, JSON.stringify(current.frame?.display))
          assert.equal(current.identities.at(-1), anchor.identities[0])
          assert.deepEqual(current.paper, anchor.paper)
          if (step.step === 2) matrixID = current.identities[0]
          if (matrixID) assert.ok(current.identities.slice(0, -1).every(id => id === matrixID))
          reply = evidence.record(current)
          if (reply) break
        }
        assert.deepEqual(edges().slice(offset).map(e => (e.down ? '>' : '<') + e.key), expected)
        const { result } = reply
        if (n === 16) {
          assert.equal(result.status, 'interrupted')
          assert.equal(result.error.code, 'evidence_budget')
          assert.equal(result.executed, 2)
          assert.equal(result.error.step, 3)
          assert.equal(result.error.inputSent, false)
          assert.equal(result.steps.length, 2)
          break
        }
        assert.equal(result.status, 'completed', result.error?.message)
        assert.equal(result.executed, 24)
        assert.equal(result.stack.depth, 24)
        assert.equal(result.steps.reduce((sum, s) => sum + s.stack.depth, 0), 301)
        assert.ok(size(result) <= MAX_RESULT_BYTES)
        t.diagnostic('5×5 matrix over 24 steps and 301 levels, result JSON ' + size(result) + ' bytes, reply with images ' + size(reply) + ' bytes')
        // Remove only objects added here. Check depth after each removal so the next group starts with the same old values.
        for (let depth = result.stack.depth - 1; depth > 0; depth--) {
          await host.callTool('press_keys', { keys: ['backspace'], holdMs: 60, intervalMs: 180 })
          const current = await snapshot()
          assert.equal(current.stack.depth, depth)
          assert.equal(current.identities.at(-1), anchor.identities[0])
        }
      }
    } finally {
      await session.close()
    }
  })
})
