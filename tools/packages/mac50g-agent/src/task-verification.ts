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
  // Keep goal dependencies local in top-to-bottom order, excluding
  // preserved levels, answers, and key paths.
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

// Use only the executor's verified prefix. Never reconstruct dependencies
// from conversation, model text, or the LCD.
export function sequenceGoals(task: SequenceTask, initial: SequenceObservation, progress: SequenceProgress): SequenceEvidence | undefined {
  const { steps, snapshot, blocked } = progress
  const { goals, permit } = task
  const last = steps.at(-1)
  if (blocked || progress.uncertain || !last || !snapshot.stack || snapshot.issue || !initial.stack ||
      initial.device?.sessionID !== snapshot.device?.sessionID) return
  const prints = steps.flatMap(step => step.print ? [step.print] : [])
  const generated = steps.filter(step => step.generation !== undefined)
  const delta = paperDelta(initial.paper, snapshot.paper)
  // Step checks verified object and tape bytes. Recheck the copy count,
  // order, and original roll across the request.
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
        // List each action at the step where it took effect. Leave unfinished key sequences empty. The plan
        // never fills in missing evidence.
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

// Index only locally confirmed steps. A null entry can support a
// reference but cannot supply a value to insert.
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
      // Only the same level of the last confirmed step may use both IDs. Equal values across steps, levels,
      // or old objects stay distinct.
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

// Expand once without interpreting inserted text. Verified values can appear directly. Intermediate values
// need references in checks.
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
  // verified covers only device effects and references. Report individual
  // model judgments and the answer separately.
  return { ...checked, status: 'verified', ...rendered }
}
