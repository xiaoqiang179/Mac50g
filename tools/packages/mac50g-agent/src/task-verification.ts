import { isDeepStrictEqual } from "node:util"
import type { SequenceAuthority, ValueRef } from "./sequence/permissions.js"
import type { FinishClaim } from './sequence/dialogue.js'
import type { SequenceProgress } from './sequence/ledger.js'
import type { SequenceStack } from './sequence/result.js'
import type { SequenceObservation } from "./sequence/readback.js"
import { paperDelta } from "./sequence/paper.js"
import { checkSequenceClaim, type Consistency } from './verification.js'

export type TaskStatus = 'verified' | 'readback' | 'insufficient' | 'mismatch' | 'pending' | 'failed'
  | 'partial' | 'unknown' | 'rejected' | 'awaiting_confirmation'
export interface TaskReview {
  completion: 'complete' | 'partial' | 'uncertain'
  checks: FinishClaim['checks']
}

export interface TaskVerdict extends Consistency {
  answer: string
  status: TaskStatus
  review?: TaskReview
}

export interface SequenceTask {
  permit: SequenceAuthority
  // 由本机持有的目标依赖，从栈顶到栈底排列，不含原样保留的旧栈。没有答案或按键路径。
  goals: readonly ValueRef[]
}

export interface SequenceEvidence {
  levels: SequenceStack['levels']
  prints: number
  display?: boolean
  execution?: {
    summary: { steps: number; actions: Record<string, string[]>; printSteps: number[]; generationSteps: number[]; preserved?: number }
    receipts: SequenceProgress['receipts']
  }
}

// 仅消费执行器保存的已验证前缀。不从对话、模型文本或 LCD 上重建依赖。
export function sequenceGoals(task: SequenceTask, initial: SequenceObservation, progress: SequenceProgress): SequenceEvidence | undefined {
  const { steps, snapshot, blocked } = progress
  const { goals, permit } = task
  const last = steps.at(-1)
  if (blocked || progress.uncertain || !last || !snapshot.stack || snapshot.issue || !initial.stack ||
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
  return {
    levels: snapshot.stack.levels.slice(0, goals.length), prints: prints.length, display: !!snapshot.frame?.display,
    execution: {
      summary: {
        // 按效果实际生效的步骤列出动作。跨步按键尚未提交时留空，不能从计划补入未发生的命令或数值。
        actions: Object.fromEntries(steps.map(s => ['s' + s.step,
          s.actions.map(action => action.type === 'cmd' ? action.command.name : 'PUSH')])),
        steps: steps.length, printSteps: steps.filter(s => s.print).map(s => s.step),
        generationSteps: generated.map(s => s.step),
        ...(kept.length === initial.stack.depth && { preserved: kept.length }),
      },
      receipts: progress.receipts,
    },
  }
}

// 只从本机确认的步骤建索引。空值表示可以引用该事实，但不能把它当成可插入的数值。
function evidenceIndex({ levels, prints, display, execution }: SequenceEvidence) {
  const index = new Map<string, string | null>([['final', null]])
  const terminal = new Map<string, string>()
  const addLevels = (prefix: string, rows: SequenceStack['levels']) => {
    for (const { level, value } of rows) if (value !== null) index.set(prefix + level, value)
  }
  addLevels('f', levels)
  if (display) index.set('lcd', null)
  for (let n = 1; n <= prints; n++) index.set('p' + n, null)
  if (execution) {
    const { summary, receipts } = execution
    if (summary.preserved !== undefined) index.set('preserved', null)
    for (let n = 1; n <= summary.steps; n++) index.set('s' + n, null)
    for (const { step, stack } of receipts ?? []) {
      if (!index.has('s' + step)) continue
      addLevels('s' + step + '.', stack.levels)
      // 只有最后一次确认的同一层能同时用两种编号。不能按值相同合并不同步骤、不同层或原有栈。
      if (step === summary.steps) {
        for (const row of levels) {
          if (row.value !== null && isDeepStrictEqual(row, stack.levels[row.level - 1])) {
            terminal.set('s' + step + '.' + row.level, 'f' + row.level)
          }
        }
      }
    }
  }
  return { index, canonical: (ref: string) => terminal.get(ref) ?? ref }
}

// 单次展开，绝不解释原值内部的文本。正文可直接使用已逐层核准的 values，中间值仍须由核对项引用。
function renderReview(claim: FinishClaim, source: SequenceEvidence) {
  const { index, canonical } = evidenceIndex(source)
  const cited = new Set(source.levels.map(row => 'f' + row.level))
  let remaining = 65536
  function render(text: string, allowed: ReadonlySet<string>) {
    const [start, ...parts] = text.split('{{')
    let result = start
    for (const part of parts) {
      const end = part.indexOf('}}')
      const ref = part.slice(0, end)
      const value = index.get(ref)
      if (end < 1 || !allowed.has(canonical(ref)) || value == null) return
      result += value + part.slice(end + 2)
      if (result.length > remaining) return
    }
    remaining -= result.length
    if (remaining >= 0) return result
  }
  const checks: TaskReview['checks'] = []
  for (const item of claim.checks) {
    if (item.status === 'met' && !item.evidence.length) return
    for (const ref of item.evidence) {
      if (!index.has(ref)) return
      cited.add(canonical(ref))
    }
    const finding = render(item.finding, new Set(item.evidence.map(canonical)))
    if (!finding) return
    checks.push({ ...item, finding })
  }
  const answer = render(claim.answer, cited)
  if (!answer) return
  const completion: TaskReview['completion'] = checks.some(c => c.status === 'missing') ? 'partial'
    : checks.some(c => c.status === 'uncertain') ? 'uncertain' : 'complete'
  return { answer, review: { checks, completion } }
}

export function verifySequenceTask(
  claim: FinishClaim, evidence: SequenceEvidence,
  language?: import('./language.js').Language,
): TaskVerdict {
  const { levels, prints } = evidence
  const checked = checkSequenceClaim(claim, levels, prints)
  const en = language === 'en'
  if (!checked.verified) return {
    ...checked, status: checked.mismatch ? 'mismatch' : 'insufficient',
    answer: en ? 'I could not verify the reported values or print count.' : checked.reason,
  }
  const rendered = renderReview(claim, evidence)
  if (!rendered) {
    const reason = en ? 'Check the evidence references, value placeholders and response length. Cite each intermediate sN.M explicitly.'
      : '请检查证据编号、栈值引用及答复长度。met 必须有依据。中间读数须在 evidence 列出具体的 sN.M，不能只列 sN。'
    return { ...checked, verified: false, status: 'insufficient', answer: reason, reason }
  }
  // verified 只证明设备效果和引用成立。模型的逐项判断与自然语言回答单独交付。
  return { ...checked, status: 'verified', ...rendered }
}
