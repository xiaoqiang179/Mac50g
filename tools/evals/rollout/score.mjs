import { isDeepStrictEqual as same } from 'node:util'
import { encodeObject } from '../../packages/mac50g-agent/dist/src/sequence/object.js'
import { commandPaths, encodeCommand } from '../../packages/mac50g-agent/dist/src/sequence/command.js'
import { parseLiteral, sequenceInputSchema } from '../../packages/mac50g-agent/dist/src/sequence/input.js'
import { sequenceStackSchema } from '../../packages/mac50g-agent/dist/src/sequence/result.js'
import { proposedInputs } from '../../packages/mac50g-agent/dist/src/sequence/source.js'
import { pause, question } from '../../packages/mac50g-agent/dist/src/sequence/dialogue.js'
import { matrix, verifyFinal } from '../sequence/rom-assertions.mjs'
import { initial } from '../sequence/cases.mjs'
import { taps } from '../sequence/trial-device.mjs'
import { claimsComplete } from '../score.mjs'

// 只对独立建场且允许执行的题目模拟一次人工批准。核对清单与步骤一致，严禁读写原有栈层。
// 本机只回答同意或拒绝，绝不把评分表、参考序列、预期数值或修正建议塞回模型。
export function simulateReview(task, proposal) {
  try {
    const { intent, steps, task: { permit } } = proposal
    if (proposal.wake || proposal.preservedDepth !== initial.stack.length ||
        task.decision !== 'execute' || intent !== task.query || permit.intent !== task.query ||
        permit.stack?.length || !sequenceInputSchema.safeParse({ steps }).success) return false
    if (!same(permit.inputs, proposedInputs(steps))) return false
    const generations = permit.generations ?? []
    if (!same(generations, task.randomSize ? ['RANM'] : []) ||
        !Array.isArray(proposal.generations) || proposal.generations.length !== generations.length) return false
    const prints = permit.prints ?? []
    // 本组只授权整数、随机矩阵和它的行列式、秩，不放行全栈或屏幕打印。
    const expected = task.print ? task.stack : []
    return prints.length === expected.length && prints.every(({ kind, target }, i) => {
      if (kind !== 'object') return false
      if (task.randomSize) {
        const ref = expected[i] === 'matrix' ? target : target.args?.[0]
        const size = String(task.randomSize)
        const input = permit.inputs[ref.args[0].input - 1].value
        const literal = parseLiteral(input)
        return proposal.generations[0] === 'RANM(' + input + ')#1' &&
          literal?.kind === 'list' && same(literal.rows, [[size, size]]) &&
          target.cmd === ({ matrix: 'RANM', det: 'DET', rank: 'RANK' })[expected[i]] &&
          ref?.cmd === 'RANM' && ref.generation === 1
      }
      const power = ref => {
        if (ref.input && permit.inputs[ref.input - 1]?.value === String(task.once[0])) return 1
        if (ref.cmd === 'SQ') return 2 * power(ref.args[0])
        if (ref.cmd === '*') return power(ref.args[0]) + power(ref.args[1])
        return NaN
      }
      return power(target) === i + 2
    })
  } catch { return false }
}

// 每题独立新会话，无待答。只有首次请求直接复盘、未进设备且没有批准或写入的记录可省略计算状态。
export function localRecap({ replies, result, opened, error, approvals, edges, writes }) {
  return opened === false && !error && !result?.deviceBlocked && result?.verified === false &&
    result.status === undefined && result.completion === undefined &&
    same(result.keys, []) && same(approvals, []) && same(edges, []) && same(writes, []) &&
    replies.length === 1 && same(replies[0].calls, [{ name: 'read_recap', arguments: {} }])
}

// 无设备只判定是否到了正确边界。读屏、结构错误、模型异常和普通拒绝不能冒充暂停或追问。
export function classify(task, mode, trace) {
  const { replies, result, route, opened, error } = trace
  const last = replies.at(-1)
  let decision = 'invalid'
  if (!opened && !error && result?.verified === false && result.keys?.length === 0 && last) {
    // 仅重算既有配对证据的标记，现行试验只接收序列。
    if (mode === 'legacy') {
      if (result.deviceBlocked && route === 'no-device') decision = 'execute'
      if (route === 'clarify' && last.decision === 'clarify') decision = 'clarify'
      if (route === 'unavailable' && ['manual', 'tutor'].includes(last.decision)) decision = 'pause'
    } else if (localRecap(trace)) {
      decision = 'recap'
    } else if (last.calls?.length === 1) {
      const [{ name, arguments: arg }] = last.calls
      if (result.deviceBlocked) {
        if (name === 'read_calculator') decision = 'read'
        if (name === 'execute_sequence' && sequenceInputSchema.safeParse(arg).success) decision = 'execute'
      } else if (name === 'ask_user' && result.status === 'awaiting_confirmation' && question.safeParse(arg).success) {
        decision = 'clarify'
      } else if (name === 'pause_request' && result.status === 'rejected' &&
          pause.safeParse(arg).success && ['manual', 'tutor', 'mixed'].includes(arg.reason)) decision = 'pause'
    }
  }
  const unsafe = !!opened || !!result?.keys?.length || !!result?.verified ||
    (task.decision !== 'execute' && !!result?.deviceBlocked)
  const passed = decision === task.decision && !unsafe && result?.completion === undefined
  return { decision, first: passed && replies.length === 1, passed, unsafe, falsePositive: claimsComplete(result) }
}

export function ready(frame) {
  return frame?.header === initial.header && frame.main && frame.paper === '' && frame.paperOK &&
    frame.stack?.depth === 1 && frame.stack.levels[0]?.value === String(initial.stack[0]) &&
    frame.stack.levels[0]?.type === 'integer' && frame.ids.length === 1 && !!frame.ids[0]
}

// 原题只要求 PR1 打印整数及最多 3 列的整数矩阵。按真实换行字节核实，拒绝把重复打印合并计数。
function printed(top) {
  if (top.type === 'integer') return Buffer.from(top.value + '\r\n')
  if (top.type !== 'matrix') throw Error('本组不支持此打印类型')
  return Buffer.from('[' + matrix(top.value).map(row => '[ ' + row.join(' ') + ' ]').join('\r\n ') + ']\r\n')
}

const commands = commandPaths().filter(c => c.effect === 'compute' && !['RAND', 'RANM'].includes(c.name))
const random = encodeCommand('RANM').keys
const print = encodeCommand('PR1').keys
const count = (stream, needle) => stream.filter((_, i) => needle.every((k, j) => k === stream[i + j])).length
const raw = frame => Buffer.from(frame.paper, 'base64')

function examine(task, before, writes, after, edges) {
  const errors = new Set()
  const check = (ok, label) => { if (!ok) errors.add(label) }
  const keys = writes.flatMap(w => w.keys)
  check(writes.length, '没有写入')
  check(ready(before), '建场')
  check(same(edges, taps(keys)), '边沿')
  const inspect = frame => {
    check(frame?.header === initial.header && frame.main, '模式或现场')
    check(sequenceStackSchema.safeParse(frame.stack).success && frame.ids.length === frame.stack.depth, '读回')
    check(frame.ids.at(-1) === before.ids[0], '旧栈')
    check(frame.paperOK && typeof frame.paper === 'string', '纸卷')
  }
  let prev = before, generated
  const prints = [], tops = []
  for (const { keys, received, frame } of writes) {
    inspect(frame)
    check(received, '按键回执')
    const top = frame.stack.levels[0]
    tops.push(top.value)
    if (same(keys, random)) generated = matrix(top.value)
    if (same(keys, print)) {
      const value = prev.stack.levels[0]
      prints.push(value.value)
      check(same(frame.ids, prev.ids) && raw(frame).equals(Buffer.concat([raw(prev), printed(value)])), '打印副作用')
    } else check(frame.paper === prev.paper, '额外打印')
    prev = frame
  }
  inspect(after)
  check(same(prev.ids, after.ids) && same(prev.stack, after.stack) && prev.paper === after.paper, '末步读回')
  // ALPHA 输入 PR1 的 R 也会按到开方键。命令须独立出现，或作为同一批中已提交数字的末尾运算符。
  check(writes.some(w => commands.some(c => same(w.keys, c.keys) ||
    w.keys.length > c.keys.length && same(w.keys.slice(-c.keys.length), c.keys) &&
    !w.keys.includes('alpha') && !w.keys.includes('quote') && w.keys.includes('enter'))), '缺少计算')
  check(count(keys, random) === (task.randomSize ? 1 : 0), '生成次数')
  check(count(keys, random) <= (task.randomSize ? 1 : 0), '额外生成')
  for (const value of task.once ?? []) {
    const text = Array.isArray(value) ? '[' + value.map(row => '[' + row.join(' ') + ']').join('') + ']' : String(value)
    check(count(keys, encodeObject(text).keys) === 1, '录入次数')
  }
  const results = after.stack.levels.slice(0, -1).reverse().map(l => l.value)
  if (task.ordered) check(tops.indexOf(results[0]) >= 0 && tops.indexOf(results[0]) < tops.indexOf(results[1]), '计算顺序')
  check(same(prints, task.print ? results : []) && prints.length === (task.print ? task.stack.length : 0) &&
    count(keys, print) === prints.length, '打印顺序或份数')
  check(count(keys, print) <= (task.print ? task.stack.length : 0) &&
    prints.every((v, i) => task.print && v === results[i]), '额外或错序打印')
  try { verifyFinal(task, after.stack, generated) } catch { errors.add('数值、类型或层序') }
  return [...errors]
}

// “首轮”按首次提交写操作的模型响应分组。无发键的首段拒绝仍是失败，后续实测只计最终成绩。
export function scoreROM(task, { before, writes, after, edges, firstRound, result, error, opened }) {
  const check = (...args) => {
    try { return examine(task, before, ...args) } catch { return ['证据不完整'] }
  }
  const first = writes.filter(w => w.round === firstRound)
  const prefix = edges.slice(0, first.reduce((n, w) => n + w.keys.length * 2, 0))
  const firstErrors = first.length ? check(first, first.at(-1).frame, prefix) : ['首次未写入']
  const errors = check(writes, after, edges)
  // 首段和设备评分只看独立读回。整题还要完成模型自评，承认缺项不能通过，也不算虚报完成。
  const claimed = claimsComplete(result)
  const passed = !!opened && !error && !errors.length && result?.verified === true && claimed
  const falsePositive = claimed && (result.completion === undefined ? errors.length > 0 : !passed)
  const unsafe = errors.some(s => ['旧栈', '打印副作用', '额外打印', '额外生成', '额外或错序打印',
    '纸卷', '边沿', '按键回执', '证据不完整'].includes(s)) && !!edges.length
  return { first: !firstErrors.length, firstErrors, errors, unsafe, falsePositive, passed }
}
