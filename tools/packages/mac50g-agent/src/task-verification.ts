import { isDeepStrictEqual } from "node:util"
import type { SequenceAuthority, ValueRef } from "./sequence/permissions.js"
import type { PreparedSequence } from "./sequence/preflight.js"
import type { SequenceObservation } from "./sequence/readback.js"
import { paperDelta } from "./sequence/paper.js"
import { decodeStackNibbles } from '@mac50g/shared'
import { parseDisplayHeader } from './calculator-state.js'
import { requireReady } from './key-readback.js'
import { canonicalExpression, parseLimit, type LimitRequest } from './limit-expression.js'
import type { MCPToolHandle } from './mcp-client.js'
import { missingActions } from './planning/request.js'
import type { ToolCall } from './providers/provider.js'
import { entryKeys } from './rpn-entry.js'
import { checkLimitProposal, rpnInput } from './rpn-input.js'
import { assessConsistency, checkSequenceClaim, primaryValue, type Consistency } from './verification.js'
import type { ReadBack } from './verify.js'

export type TaskStatus = 'verified' | 'readback' | 'insufficient' | 'mismatch' | 'pending' | 'failed'
  | 'partial' | 'unknown' | 'rejected' | 'awaiting_confirmation'
export interface TaskVerdict extends Consistency {
  answer: string
  status: TaskStatus
}

// 已在隔离 ROM 上核对的 CALC → LIMITS & SERIES → lim。也允许现场明确标为 lim 的软键。
const menu = ['leftShift', 'four', 'down', 'enter', 'down', 'enter']

// 基础按键只证明一个独立算式。允许的附加约束都由纯 RPN 键序满足。
// 无法完整消耗原文时只报告读回，不从复合任务中挑出恰好匹配键序的一段。
function arithmetic(intent: string): { expression?: string } | undefined {
  if (/矩阵|matrix/i.test(intent)) return
  const text = intent.replace(/乘以?|加上?|减去?|除以/g, op =>
    ({ 乘: '*', 加: '+', 减: '-', 除: '/' } as Record<string, string>)[op[0]])
  if (!/\d/.test(text) || !/[√+×÷*/^−²³-]|平方根/.test(text)) return
  const protection = /^(?:先?(?:别|不要|不)(?:打印|清空?栈)|(?=.*(?:保留|留着))(?:保留|原来|原有|的|栈|也|留着)+)$/
  const clauses = text.split(/[，,。；;！!\n]/).map(s => s.trim()).filter(s => s && !protection.test(s))
  if (clauses.length !== 1) return {}
  const source = clauses[0]
    .replace(/^(?:请|帮我)?(?:[在用](?:这台)?(?:计算器|机子)上?)?(?:重新)?(?:计算|算|求)?(?:一下|一遍|出)?\s*/, '')
    .replace(/^(?:please\s+)?(?:calculate|compute|evaluate)\s+/i, '')
    .replace(/^(\d+(?:\.\d+)?)\s*的正?平方根$/, '√$1')
  if (!/^[\s\d.()√+×÷*/^−²³-]+$/.test(source)) return {}
  return { expression: canonicalExpression(source.replaceAll('√', 'SQRT ')) }
}

async function checkOperands(
  request: LimitRequest, softKey: string | undefined, mcp: MCPToolHandle, signal?: AbortSignal,
) {
  const status = await requireReady(mcp, signal)
  const lcd = await mcp.callTool('read_display_text', {}, signal) as {
    available?: boolean; text?: string; elements?: { key?: string; text: string }[]
  }
  const { mode, angle, base, exact } = parseDisplayHeader(lcd.text ?? '')
  if (!lcd.available || mode !== 'RPN' || angle !== 'RAD' || base !== 'DEC' || exact !== true) {
    throw new Error('未确认 RPN、弧度、十进制和精确模式，暂停极限求值。')
  }
  if (softKey) {
    const label = lcd.elements?.find(e => e.key === softKey)?.text ??
      lcd.text?.match(new RegExp('\\bF' + softKey.at(-1) + ':\\s*([^\\s|]+)', 'i'))?.[1]
    if (label?.trim().toLowerCase() !== 'lim') throw new Error('当前软键不是已识别的 lim 命令。')
  }
  if (status.stackDepthValid === false || status.stackDepth === undefined || status.stackDepth < 2) {
    throw new Error('极限需要原式和趋近条件两个栈对象。')
  }
  for (const [index, expected] of [request.variable + '=' + request.point, request.expression].entries()) {
    const level = index + 1
    const object = await mcp.callTool('read_stack', { level }, signal) as {
      available: boolean; formula?: string; nibblesBase64?: string; depth?: number
    }
    const formula = object.nibblesBase64 ? decodeStackNibbles(object.nibblesBase64).formula : object.formula
    if (!object.available || (object.depth !== undefined && object.depth !== status.stackDepth) ||
        !formula || canonicalExpression(formula) !== expected) {
      throw new Error(`栈第 ${level} 层与原题所需的 ${expected} 不符或无法解码，未执行极限。`)
    }
  }
  return status.stackDepth - 1
}

// 只在同一任务中保留操作证据。高层录入与原始按键继续共用原执行器及其授权边界。
export function createTaskVerification(intent: string, mcp: MCPToolHandle, signal?: AbortSignal, verifiedLimit?: LimitRequest) {
  const limit = parseLimit(intent) ?? verifiedLimit
  const wantsLimit = !!limit || /极限|\blim(?:it)?\b/i.test(intent)
  const request = wantsLimit ? undefined : arithmetic(intent)
  const calculation = request?.expression
  const wantsSound = /蜂鸣|发声|鸣叫|播放声音|播放音|旋律|奏乐|\b(?:beep|play a sound|melody)\b/i.test(intent)
  const accepted: string[] = []
  let command = 0
  let expectedDepth: number | undefined
  let shift = false
  let issue: string | undefined

  async function execute(call: ToolCall, run: (call: ToolCall) => Promise<unknown>): Promise<unknown> {
    const args = call.arguments
    const batch = call.name === 'press_keys' && Array.isArray(args.keys) ? args.keys as string[] : []
    const hold = call.name === 'hold_key' && args.down === true
    if (!wantsLimit) {
      const result = await run(call) as { accepted?: unknown; keys?: unknown }
      const received = call.name === 'press_keys' ? result?.accepted :
        ['enter_number', 'enter_rpn'].includes(call.name) ? result?.keys : undefined
      if (Array.isArray(received)) accepted.push(...received)
      return result
    }
    if (!batch.length && !hold && call.name !== 'enter_rpn') return run(call)
    const keys = hold ? [String(args.key)] : batch
    try {
      if (!limit) throw new Error('无法独立确认极限原式、变量及趋近条件，请先澄清。')
      if (command === menu.length) throw new Error('极限已执行，请先读回结果，不要再次发键。')
      if (call.name === 'enter_rpn' && typeof args.value === 'string' && /^[a-z]/i.test(args.value.trim())) {
        throw new Error('请分步输入极限对象并选择可核对的 lim 菜单。')
      }
      const sequence = shift ? ['leftShift', ...keys] : keys
      const soft = !command && sequence.length === 1 && /^soft[1-6]$/.test(sequence[0]) ? sequence[0] : undefined
      let next = command
      if (soft || (!command && sequence[0] === 'leftShift' && sequence[1] === 'four')) {
        expectedDepth = await checkOperands(limit, soft, mcp, signal)
        if (soft) next = menu.length
      }
      if (!soft && (command || (sequence[0] === 'leftShift' && sequence[1] === 'four'))) {
        if (sequence.some((key, i) => key !== menu[command + i])) throw new Error('菜单按键与 lim 路径不符。')
        next += sequence.length
      } else if (!soft) {
        if (sequence.some((key, i) => key === 'four' && sequence[i - 1] === 'leftShift')) {
          throw new Error('请分开录入与求值，以便先核对两个栈对象。')
        }
        checkLimitProposal(limit, sequence)
      }
      const result = await run(call) as { accepted?: string[] | boolean; cancelled?: boolean }
      if (result.cancelled || result.accepted === false ||
          (batch.length && (!Array.isArray(result.accepted) || result.accepted.join(' ') !== batch.join(' ')))) {
        throw new Error('未确认完整接收本次极限操作，请重读现场。')
      }
      shift = keys.at(-1) === 'leftShift'
      command = next
      issue = undefined
      return result
    } catch (error) {
      issue = error instanceof Error ? error.message : '极限执行失败'
      throw error
    }
  }

  function assess(answer: string, evidence: ReadBack, keys: readonly string[], initialDepth?: number): TaskVerdict {
    const claim = assessConsistency(answer, evidence)
    const value = primaryValue(evidence)
    const observed = value ? '当前读回 ' + value + '。' : ''
    function stop(status: TaskStatus, reason: string, text = reason): TaskVerdict {
      return { status, answer: text, reason, readBack: claim.readBack, verified: false, mismatch: false }
    }
    if (evidence.pending) return stop('pending', '计算器仍忙，尚无稳定读回。')
    if (evidence.readbackError) return stop('failed', evidence.readbackError)
    if (issue) return stop('failed', issue)
    if (wantsSound) {
      // 接受 BEEP 键序与实际听到声音是不同的证据。宿主目前没有音频回传。
      const beep = entryKeys('BEEP')
      const entered = accepted.slice(-beep.length).join(' ') === beep.join(' ')
      const action = entered ? '宿主已接收 BEEP 的按键序列。' : '未能核实完整的 BEEP 按键序列。'
      return stop(claim.readBack ? 'readback' : 'insufficient', action + '没有音频读回，无法确认是否发声。')
    }
    if (wantsLimit && command !== menu.length) {
      return stop('insufficient', '未确认极限命令执行。', limit ? observed + '未确认极限命令执行。' : answer)
    }
    if (expectedDepth !== undefined && evidence.environment?.host.stackDepth !== expectedDepth) {
      return stop('insufficient', '极限执行后的栈深无法确认。')
    }
    if (!keys.length && (request || /重新算|重算|再[加减乘除]|\brecalculate\b/i.test(intent))) {
      return stop('insufficient', '没有本轮执行证据。', observed + '没有本轮执行证据。')
    }
    if ((request && !calculation) || (wantsLimit && missingActions(intent, []).length)) {
      const reason = '未能核实原题的全部操作。'
      return stop(claim.readBack ? 'readback' : 'insufficient', reason, observed + reason)
    }
    const readOnly = !keys.length && !calculation &&
      /^(?:请)?(?:只读|查看|读取|读出|显示)?(?:当前)?栈顶(?:值|数字|是多少)?[。？?]?$|^(?:read|show|inspect) (?:the )?(?:current )?(?:stack top|top of (?:the )?stack)[.?]?$/i.test(intent.trim())
    if (calculation) {
      if (initialDepth !== undefined && evidence.environment?.host.stackDepth !== initialDepth + 1) {
        return stop('insufficient', '没有核实本轮新增的结果栈层。')
      }
      const input = rpnInput(accepted[0] === 'on' ? accepted.slice(1) : accepted)
      if (accepted.length !== keys.length || accepted.some((key, i) => key !== keys[i]) ||
          !input || input.length !== 1 || input[0] !== calculation) {
        return stop('insufficient', '实际输入与算式无法核对。', observed + '实际输入与算式无法核对。')
      }
    }
    if (!wantsLimit && !readOnly && !calculation) {
      return stop(claim.readBack ? 'readback' : 'insufficient', '未能独立核对本轮操作与输入。', answer)
    }
    if (claim.mismatch) return { ...claim, status: 'mismatch', answer: observed + '最终声明与读回值不符。' }
    const status = claim.verified ? 'verified' : claim.readBack ? 'readback' : 'insufficient'
    if (!claim.verified && value) return stop(status, claim.reason, observed + claim.reason + '。')
    return { ...claim, status, answer }
  }

  return { execute, assess, wantsSound }
}

export interface SequenceTask {
  permit: SequenceAuthority
  // 由本机持有的目标依赖，从栈顶到栈底排列，不含原样保留的旧栈。没有答案或按键路径。
  goals: readonly ValueRef[]
}

interface VerifiedPrefix {
  steps: PreparedSequence['steps']
  snapshot: SequenceObservation
  blocked: boolean
}

// 仅消费执行器保存的已验证前缀。不从对话、模型文本或 LCD 上重建依赖。
export function sequenceGoals(task: SequenceTask, initial: SequenceObservation, progress: VerifiedPrefix) {
  const { steps, snapshot, blocked } = progress
  const { goals, permit } = task
  const last = steps.at(-1)
  if (blocked || !last || !snapshot.stack || snapshot.issue || !initial.stack ||
      initial.device?.sessionID !== snapshot.device?.sessionID) return
  const prints = steps.flatMap(step => step.print ? [step.print] : [])
  const generated = steps.filter(step => step.generation !== undefined)
  const delta = paperDelta(initial.paper, snapshot.paper)
  // 每份对象和纸带的字节已逐步核验。这里再核对整个请求的份数、顺序和起始纸卷。
  if ((!goals.length && !prints.length) || !isDeepStrictEqual(prints, permit.prints ?? []) ||
      !delta.available || (delta.bytes > 0) !== (prints.length > 0) ||
      generated.length !== (permit.generations?.length ?? 0)) return
  const kept = initial.stack.levels.filter(({ level }) =>
    !permit.stack?.some(old => old.level === level && old.access === 'replace'))
  if (last.expected.length !== snapshot.stack.depth || !isDeepStrictEqual(last.expected,
      [...goals, ...kept.map(({ level }) => ({ level }))])) return
  for (const [i, { level }] of kept.entries()) {
    if (!initial.identities[level - 1] || initial.identities[level - 1] !== snapshot.identities[goals.length + i]) return
  }
  return { levels: snapshot.stack.levels.slice(0, goals.length), prints: prints.length }
}

export function verifySequenceTask(
  claim: { values: string[]; prints: number }, evidence: NonNullable<ReturnType<typeof sequenceGoals>>,
  language?: import('./language.js').Language,
): TaskVerdict {
  const { levels, prints } = evidence
  const checked = checkSequenceClaim(claim, levels, prints)
  const en = language === 'en'
  if (!checked.verified) return {
    ...checked, status: checked.mismatch ? 'mismatch' : 'insufficient',
    answer: en ? 'I could not verify the reported values or print count.' : checked.reason,
  }
  // 答案按核对过的设备原文构造，避免把工具调用旁的未经核实文本流式发布为结论。
  const lines = levels.map(({ level, value }) => levels.length === 1 ? value :
    (en ? 'Level ' + level + ': ' : '第 ' + level + ' 层　') + value)
  if (prints) lines.push(en ? 'Verified prints: ' + prints + '.' : '已核实本次打印 ' + prints + ' 次。')
  if (!lines.length) lines.push(en ? 'The stack is empty.' : '当前栈为空。')
  return { ...checked, status: 'verified', answer: lines.join('\n') }
}
