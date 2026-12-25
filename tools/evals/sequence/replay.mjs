// 仅将旧原型的真实读回投影到新协议，不能据此声称新执行器已经驱动过 ROM。
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { SequenceReplay } from '../../packages/mac50g-agent/dist/src/sequence/replay.js'
import { sequenceDelivery } from '../../packages/mac50g-agent/dist/src/sequence/delivery.js'
import { archive, checkRecord } from './baseline.mjs'
import { listValues, scoreCase } from './score.mjs'

function stackOf(frame) {
  const { depth, stack } = frame
  assert.equal(stack.length, depth, '旧记录没有完整栈')
  // 原型按栈底到顶存放。只使用实际读回或其原始对象，不能用提交的操作补全。
  const levels = [...stack].reverse().map((item, index) => {
    const { level, objectType, formula, text } = item
    assert.ok(item.available && item.depth === depth && level === index + 1, '旧记录栈层不一致')
    if (objectType && (formula ?? text) != null) return { level, type: objectType, value: formula ?? text }
    const list = item.nibblesBase64 && listValues(item)
    return list ? { level, type: 'list', value: '{' + list.join(' ') + '}' } : { level, type: 'unknown', value: null }
  })
  return { depth, levels }
}

function screenOf(lcd) {
  const lines = lcd.split('\n')
  const slots = lines.pop().split(' | ')
  assert.equal(slots.length, 6, '旧记录缺少软键')
  const softkeys = slots.map((slot, i) => {
    const prefix = 'F' + (i + 1) + ':'
    assert.ok(slot.startsWith(prefix), '软键编号不一致')
    return slot.slice(prefix.length).trim()
  })
  return { text: lines.join('\n'), softkeys }
}

function paperDelta(start, end) {
  // 此适配器只处理纯文本样本。重置或截短会使原来的字节基线失效。
  const prefix = start.text ? start.text + '\n' : ''
  const bytes = end.bytes - start.bytes
  if (!start.available || !end.available || start.graphicsLineCount || end.graphicsLineCount ||
    bytes < 0 || !(bytes ? end.text.startsWith(prefix) : end.text === start.text)) {
    return { available: false, text: null, bytes: null }
  }
  return { available: true, text: bytes ? end.text.slice(prefix.length) : '', bytes }
}

export function adaptAttempt(before, attempt) {
  assert.ok(attempt.steps.length > 0, '空提交应在入口拒绝')
  const steps = []
  let error, frame = before
  for (const { op, keys, receipt, after } of attempt.steps) {
    assert.deepEqual(op, attempt.seq[steps.length], '操作与提交不一致')
    assert.ok(keys.length && !receipt.cancelled && receipt.rejected.length === 0, '旧记录回执不完整')
    assert.deepEqual(receipt.accepted, keys, '按键回执不符')
    const step = steps.length + 1
    steps.push({ step, op, stack: stackOf(after) })
    // 若旧执行器误把命令当成名字压栈，只截取首次出错现场，不能拿后续终帧代替。
    if (op.cmd && after.depth === frame.depth + 1 && after.lcd.split('\n').includes("1: '" + op.cmd + "'")) {
      error = { code: 'command_as_name', message: '命令作为名称入栈', step, inputSent: true }
    } else if (attempt.issue && /\bError:/.test(after.lcd)) {
      error = { code: 'calculator_error', message: attempt.issue, step, inputSent: true }
    }
    frame = after
    if (error) break
  }
  if (!error) {
    assert.ok(!attempt.issue && steps.length === attempt.seq.length, '不能确认完整执行')
    assert.deepEqual(frame.stack, attempt.final.stack, '终栈与末步读回不同')
    assert.deepEqual(frame.paper, attempt.final.paper, '纸带与末步读回不同')
    frame = attempt.final
  }
  const printer = paperDelta(before.paper, frame.paper)
  if (!printer.available) {
    error = { code: 'printer_unavailable', message: '无法核实本次纸带增量', step: steps.length, inputSent: true }
  }
  const result = {
    status: !printer.available ? 'unknown' : error ? 'interrupted' : 'completed', total: attempt.seq.length,
    executed: steps.length - (error ? 1 : 0), steps, stack: stackOf(frame),
    display: screenOf(frame.lcd), printer,
    ...(error && { error }),
  }
  // 只有包内保存了对应终帧时，调用方才可补上图片附件。
  return { input: { steps: attempt.seq }, reply: { result, lcd: null } }
}

export async function replayArchive(path) {
  const zip = archive(path)
  const rows = []
  for (const id of ['Q14', 'Q12', 'Q15', 'Q03']) {
    const prefix = 'enabled/' + id
    const record = zip.read(prefix + '.record.json')
    checkRecord(record, id)
    const { initial, attempts } = record
    if (id === 'Q03') {
      assert.equal(attempts.length, 1)
      assert.deepEqual(attempts[0].seq, [])
      assert.deepEqual(record.edges, [])
      for (const n of [1, 2]) assert.equal(zip.read(prefix + '.' + n + '.response.json').finish, 'length')
      // 原型空提交仅用来验证预检，不能虚构一次设备执行。
      const { result } = await new SequenceReplay([]).execute({ steps: [] })
      assert.equal(result.status, 'rejected')
      assert.equal(result.total, 0)
      rows.push({ id, truncated: 2, keys: 0, executions: 0 })
      continue
    }
    const samples = attempts.map((a, i) => {
      const before = i ? attempts[i - 1].final : initial
      const sample = adaptAttempt(before, a)
      // 旧原型只保存每次提交的终帧。回放若提前中断，不能把后续图片当作当前现场。
      const { result } = sample.reply
      if (result.steps.length === a.steps.length) {
        assert.deepEqual(result.display, screenOf(a.final.lcd))
        assert.deepEqual(result.stack, stackOf(a.final))
        assert.deepEqual(result.printer, paperDelta(before.paper, a.final.paper))
        sample.reply.lcd = zip.lcd(prefix + '.' + (i + 1) + '.png')
      }
      return sample
    })
    const replay = new SequenceReplay(samples)
    for (const [i, { input, reply }] of samples.entries()) {
      const actual = await replay.execute(input)
      assert.deepEqual(actual, reply, id + ' 只读返回与证据不符')
      const { status, executed, total, steps, printer } = actual.result
      const { message, event } = sequenceDelivery(id + '-' + (i + 1), input, actual)
      assert.deepEqual(JSON.parse(message.content[0].text), event.result)
      assert.equal(Boolean(event.error), status !== 'completed')
      assert.deepEqual(message.content.slice(1), actual.lcd ? [actual.lcd] : [])
      rows.push({ id, attempt: i + 1, status, executed, total, bytes: printer.bytes,
        lcdAttached: actual.lcd !== null,
        omitted: attempts[i].steps.length - steps.length, originalPassed: scoreCase(record, i + 1).ok })
    }
  }
  // 独立对照目标停点与旧版完整轨迹的得分。中断样本不能因为按键已发送就算作成功。
  assert.deepEqual(rows.filter(r => r.attempt).map(r =>
    [r.id, r.attempt, r.status, r.executed, r.total, r.bytes, r.omitted, r.originalPassed]), [
    ['Q14', 1, 'completed', 4, 4, 6, 0, true],
    ['Q12', 1, 'interrupted', 3, 4, 0, 0, false],
    ['Q12', 2, 'completed', 2, 2, 0, 0, true],
    ['Q15', 1, 'interrupted', 5, 8, 0, 2, false],
  ])
  return rows
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  assert.equal(process.argv.length, 3, '请提供方案三的 ZIP 证据包')
  console.log(JSON.stringify(await replayArchive(process.argv[2]), null, 2))
}
