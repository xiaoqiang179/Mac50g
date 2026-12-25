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
  error?: string
}

const uncertain = '上次按键结果未知，请先读回栈或纸带核对，勿重发。'
const dialog = '未识别当前弹窗，暂停输入。请先重新读屏核对现场。'
function newTask(intent: string) {
  return {
    intent, steps: [] as string[], completed: 0, writes: [] as Write[], observation: {} as Observation,
    idle: false, poweredOff: false, obscured: false, busy: false, lost: undefined as Write | undefined,
    before: {} as Observation,
  }
}
type Task = ReturnType<typeof newTask>

// 只留复盘所需的可读字段。凭据、原始对象和截图都不进入可导出的快照。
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
  // 无法仅凭“队列空了”推断按键效果，还需可见的状态变化。
  const changed = (Object.keys(current) as (keyof Observation)[])
    .some(key => current[key] !== undefined && task.before[key] !== undefined && current[key] !== task.before[key])
  if (write.state === 'accepted' && task.idle && !task.obscured && changed) write.state = 'executed'
}

// 每个计算器会话各持有一个实例，不持久化或还原机器。这里仅复核现场，续算由执行器处理。
// 隔离网页可共享已消耗版本号，其他待办、现场和操作记录始终按会话创建。
export function createCheckpoint(usedRevisions = new Set<string>()) {
  let task = newTask('')
  const sequence = createSequenceMemory()
  // 追问保留原话，不保存设备权限。回答问题后必须由本机会话重新核准。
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
        if (active.busy) throw new Error('请等待上次输入完成。')
        const powerOn = active.poweredOff && active.writes.length === 0 && name === 'press_keys' &&
          requested.length === 1 && requested[0] === 'on'
        if (!release && active.obscured && !powerOn) throw new Error(dialog)
        // 未知写入只能由序列回执核实，任何命令都不能绕过此处继续输入。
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
          // 宿主明确报告没有发生长按边沿时，不把重复请求当作新按键。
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
            write.error = '未确认完整接收本次输入。'
            active.lost = write
          } else {
            write.state = 'accepted'
          }
          return result
        } catch (error) {
          active.lost = write
          write.state = 'unknown'
          write.error = uncertain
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
    // 首个受控写入才替换复盘内容。等待结果期间移除旧的可恢复凭据，异常退出也不能冒用。
    beginSequence(intent: string) {
      question = undefined
      sequence.discard()
      task = newTask(intent)
    },
    saveSequence(record: SequenceRecord) {
      const { steps, snapshot, blocked } = record.progress
      const last = task.writes.at(-1)
      // 开机是单独核实的控制按键，保留在复盘中，不占模型步骤或可恢复的后缀。
      const first = task.writes[0]
      const wake = first?.requested.length === 1 && first.requested[0] === 'on' && first.accepted[0] === 'on'
      if (steps.length === task.writes.length - (wake ? 1 : 0) && last && !blocked) {
        // 仅限正常双读或未知步骤经过批次及副作用核对后。不能从外部输入推测已接收的键。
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
      if (usedRevisions.has(revision)) throw Error('该任务版本已执行。')
      usedRevisions.add(revision)
    },
    // 尚未核准的澄清只留在本会话，不覆盖已执行任务，不能从客户端历史重建。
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
