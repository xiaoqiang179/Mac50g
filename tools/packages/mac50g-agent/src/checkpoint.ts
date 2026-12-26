import { isAbortError, throwIfAborted } from './abort.js'
import { idleOff } from './key-readback.js'
import type { MCPToolHandle } from './mcp-client.js'
import { createSequenceMemory, type SequenceRecord } from './sequence/memory.js'
import { enrichStackResult } from './stack-formula.js'

interface Observation {
  displayText?: string
  stack?: string
  printer?: string
  depth?: number
}

interface Write extends Observation {
  tool: 'press_keys' | 'hold_key'
  requested: string[]
  accepted: string[]
  state: 'requested' | 'accepted' | 'executed' | 'verified' | 'unknown'
  error?: 'incompleteReceipt' | 'unknownWrite'
}

const uncertain = 'Previous input is unconfirmed. Check the stack or paper before sending any more keys.'
const dialog = 'Input paused because the dialog is unrecognized. Read the display again before continuing.'
function newTask(intent: string) {
  return {
    intent, steps: [] as string[], completed: 0, writes: [] as Write[], observation: {} as Observation,
    idle: false, poweredOff: false, obscured: false, busy: false, lost: undefined as Write | undefined,
    before: {} as Observation,
  }
}
type Task = ReturnType<typeof newTask>

// Export only readable recap fields. Exclude credentials, raw objects, and screenshots.
function observe(task: Task, name: string, args: Record<string, unknown>, result: unknown) {
  if (!result || typeof result !== 'object') return
  const data = result as Record<string, unknown>
  const current = task.observation
  if (name === 'get_status') {
    task.poweredOff = idleOff(data)
    task.idle = data.cpuIdle === true && data.keyboardPending === false && !data.shutdown
    current.depth = data.stackDepthValid !== false && typeof data.stackDepth === 'number' ? data.stackDepth : undefined
  } else if (name === 'read_display_text' || name === 'read_display') {
    current.displayText = typeof data.text === 'string' ? data.text : undefined
    task.obscured = Number(data.mainRegionUnrecognizedRatio) >= 0.5 ||
      /^\[未识别\]$/.test(current.displayText?.trim() ?? '')
  } else if (name === 'read_stack' && args.level === 1) {
    const object = enrichStackResult(result) as { formula?: string; text?: string }
    current.stack = data.available ? object.formula ?? object.text : undefined
  } else if (name === 'read_printer') {
    current.printer = data.available && typeof data.text === 'string' ? data.text.slice(-2048) : undefined
  } else return
  const write = task.writes.at(-1)
  if (!write) return
  Object.assign(write, current)
  // An empty queue alone cannot establish a key's effect. Require a visible state change.
  const changed = (Object.keys(current) as (keyof Observation)[])
    .some(key => current[key] !== undefined && task.before[key] !== undefined && current[key] !== task.before[key])
  if (write.state === 'accepted' && task.idle && !task.obscured && changed) write.state = 'executed'
}

// One instance per calculator session checks state without saving or
// restoring the machine. The executor resumes work.
// Isolated web sessions may share spent revision IDs. Keep pending tasks,
// state, and action history session-local.
export function createCheckpoint(usedRevisions = new Set<string>()) {
  let task = newTask('')
  const sequence = createSequenceMemory()
  // A clarification keeps the request without device permissions. The local
  // session must approve again after the reply.
  let question: { original: string; question: string } | undefined

  function wrap(mcp: MCPToolHandle): MCPToolHandle {
    return {
      listTools: signal => mcp.listTools(signal),
      close: () => mcp.close(),
      async callTool(name, args, signal) {
        throwIfAborted(signal)
        const active = task
        if (name !== 'press_keys' && name !== 'hold_key') {
          const result = await mcp.callTool(name, args, signal)
          observe(active, name, args, result)
          return result
        }
        const release = name === 'hold_key' && args.down === false
        const requested = name === 'press_keys' ? [...args.keys as string[]] : [String(args.key) + (release ? '↑' : '↓')]
        if (active.busy) throw new Error('Wait for the previous input to finish.')
        const powerOn = active.poweredOff && active.writes.length === 0 && name === 'press_keys' &&
          requested.length === 1 && requested[0] === 'on'
        if (!release && active.obscured && !powerOn) throw new Error(dialog)
        // Only a sequence receipt can resolve an unknown write. No command
        // may bypass this check and continue input.
        if (!release && active.lost) throw new Error(uncertain)
        const write: Write = { tool: name, requested, accepted: [], state: 'requested' }
        active.writes.push(write)
        active.before = active.observation
        active.observation = {}
        active.idle = false
        active.poweredOff = false
        active.busy = true
        try {
          const result = await mcp.callTool(name, args, signal) as { accepted?: string[] | boolean; cancelled?: boolean; changed?: boolean }
          // A repeated hold request counts as no new key when the host confirms there was no edge.
          if (name === 'hold_key' && (result?.accepted === false || result?.changed === false)) {
            active.writes.pop()
            active.observation = active.before
            return result
          }
          const received = name === 'hold_key' && result?.accepted === true ? requested : result?.accepted
          if (!Array.isArray(received) || !received.every((key, i) => key === requested[i])) throw new Error(uncertain)
          write.accepted = [...received]
          if (result?.cancelled || write.accepted.length !== requested.length) {
            write.state = 'unknown'
            write.error = 'incompleteReceipt'
            active.lost = write
          } else {
            write.state = 'accepted'
          }
          return result
        } catch (error) {
          active.lost = write
          write.state = 'unknown'
          write.error = 'unknownWrite'
          if (signal?.aborted || isAbortError(error)) throw error
          throw new Error(uncertain)
        } finally {
          active.busy = false
        }
      },
    }
  }

  return {
    wrap, sequence,
    // Replace the recap on the first controlled write. Drop old resume credentials while awaiting the
    // result in case of failure.
    beginSequence(intent: string) {
      question = undefined
      sequence.discard()
      task = newTask(intent)
    },
    saveSequence(record: SequenceRecord) {
      const { steps, snapshot, blocked } = record.progress
      const last = task.writes.at(-1)
      // Verify the power key separately and keep it in the recap. It
      // consumes no model step and cannot be resumed.
      const first = task.writes[0]
      const wake = first?.requested.length === 1 && first.requested[0] === 'on' && first.accepted[0] === 'on'
      if (steps.length === task.writes.length - (wake ? 1 : 0) && last && !blocked) {
        // Record accepted keys only after a stable double read or batch and
        // side-effect checks for an uncertain step.
        if (last.state === 'unknown') {
          last.accepted = [...last.requested]
          last.error = undefined
          task.lost = undefined
        }
        last.state = 'executed'
        const observation = { depth: snapshot.stack?.depth, stack: snapshot.stack?.levels[0]?.value ?? undefined,
          displayText: snapshot.frame?.display?.text }
        task.observation = observation
        Object.assign(last, observation)
      }
      task.steps = steps.map(({ op }) => 'cmd' in op ? op.cmd : 'push' in op ? 'push' : 'keys')
      task.completed = steps.length
      sequence.save(record)
    },
    sequenceUsed: (revision: string) => usedRevisions.has(revision),
    useSequence(revision: string) {
      if (usedRevisions.has(revision)) throw Error('This task revision has already run.')
      usedRevisions.add(revision)
    },
    // Keep unapproved clarifications in this session. They cannot replace an
    // executed task or be restored from client history.
    sequenceQuestion: () => question && { ...question },
    setSequenceQuestion(value?: typeof question) { question = value && { ...value } },
    begin(intent: string) { sequence.cancel(); question = undefined; task = newTask(intent) },
    finish(verified: boolean) {
      if (!verified || task.lost) return
      const last = task.writes.at(-1)
      if (last?.state === 'executed') last.state = 'verified'
    },
    snapshot() {
      const { intent, steps, completed, writes, observation } = task
      return structuredClone({ intent, steps, completed, writes, observation, keys: writes.flatMap(w => w.accepted) })
    },
  }
}

export type Checkpoint = ReturnType<typeof createCheckpoint>
