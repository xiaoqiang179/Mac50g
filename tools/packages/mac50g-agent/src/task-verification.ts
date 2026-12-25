import { isDeepStrictEqual } from "node:util"
import type { SequenceAuthority, ValueRef } from "./sequence/permissions.js"
import type { PreparedSequence } from "./sequence/preflight.js"
import type { SequenceObservation } from "./sequence/readback.js"
import { paperDelta } from "./sequence/paper.js"
import { checkSequenceClaim, type Consistency } from './verification.js'

export type TaskStatus = 'verified' | 'readback' | 'insufficient' | 'mismatch' | 'pending' | 'failed'
  | 'partial' | 'unknown' | 'rejected' | 'awaiting_confirmation'
export interface TaskVerdict extends Consistency {
  answer: string
  status: TaskStatus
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
