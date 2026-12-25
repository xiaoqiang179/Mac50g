import assert from 'node:assert/strict'
import test from 'node:test'
import { withHost } from '../host.mjs'
import { CalculatorSession } from '../../packages/mac50g-agent/dist/src/calculator-session.js'
import { encodeObject } from '../../packages/mac50g-agent/dist/src/sequence/object.js'
import { encodeCommand } from '../../packages/mac50g-agent/dist/src/sequence/command.js'
import { parseLiteral } from '../../packages/mac50g-agent/dist/src/sequence/input.js'
import { readSequenceSnapshot } from '../../packages/mac50g-agent/dist/src/sequence/readback.js'
import { paperDelta, verifyPaperStep } from '../../packages/mac50g-agent/dist/src/sequence/paper.js'

const size = obj => Buffer.byteLength(JSON.stringify(obj))
const cmd = name => encodeCommand(name).keys
const push = text => encodeObject(text).keys

test('隔离 ROM 区分同深换值、重复打印、实际打印帧、深栈大矩阵和弹窗', async t => {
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
        // 快照本身不消费键或纸带。再取一份原始数据检查对象数和相同的物理帧。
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

      // 仅在隔离设备上拆分键序，实验核实 ROM 究竟打印了哪一帧。不能授权打印别的画面。
      const print = cmd('PRLCD')
      const entering = await read(print.slice(0, -1), 'not_main_stack')
      assert.equal(entering.stack, null)
      const printed = await read(print.slice(-1))
      assert.deepEqual(printed.identities, whole.identities)
      const graphics = pixels => verifyPaperStep(whole.paper, printed.paper, 'PRLCD', whole.stack, pixels)
      assert.equal(graphics(whole.frame.pixels).verified, false)
      assert.equal(graphics(entering.frame.pixels).verified, true)
      assert.equal(graphics(entering.frame.pixels).delta.bytes, 1350)

      // 新矩阵在主屏只能显示一部分。读回仍要包含全部 256 项以及 LCD 下方不可见的旧层。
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
      for (const [name, value] of [['16×16 矩阵', large], ['含矩阵的 15 层栈', deep]]) {
        t.diagnostic(name + '，完整栈 JSON ' + size(value.stack) + ' 字节，PNG ' +
          Buffer.byteLength(value.frame.lcd.data, 'base64') + ' 字节，Base64 ' + value.frame.lcd.data.length + ' 字节')
      }
      const popup = await read(['mode'], 'not_main_stack')
      assert.equal(popup.stack, null)
      assert.match(popup.frame.display.text, /CALCULATOR MODES/)
    } finally {
      await session.close()
    }
  })
})
