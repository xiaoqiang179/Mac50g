import { isDeepStrictEqual } from "node:util"
import type { SequenceAuthority, ValueRef } from "./sequence/permissions.js"
import type { SequenceProgress } from './sequence/ledger.js'
import type { SequenceStack } from './sequence/result.js'
import type { SequenceObservation } from "./sequence/readback.js"
import { paperDelta } from "./sequence/paper.js"

export type TaskStatus = 'answered' | 'verified' | 'readback' | 'insufficient' | 'mismatch' | 'pending' | 'failed'
  | 'partial' | 'unknown' | 'rejected' | 'awaiting_confirmation'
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

// Preserve level order. A missing value leaves the observation incomplete,
// even if the model supplied a plausible string in its answer.
export function measuredValues(levels: SequenceStack['levels']): string[] | undefined {
  const values: string[] = []
  for (const { value } of levels) {
    if (value === null) return
    values.push(value)
  }
  return values
}
