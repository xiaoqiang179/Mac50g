import type { PendingRequest } from './planning/dialogue.js'
import { isAbortError, throwIfAborted } from './abort.js'
import { idleOff } from './key-readback.js'
import type { MCPToolHandle } from './mcp-client.js'
import type { MatrixContinuation } from './planning/index.js'
import { sameObject, type ObjectRead } from './planning/observe.js'
import { createObjectMemory, createSequenceMemory, type SequenceRecord, type ObjectOutput, type ObjectUse, type VerifiedOperation } from './object-memory.js'
import { matrixRows } from './planning/request.js'
import { entryKeys } from './rpn-entry.js'
import { enrichStackResult } from './stack-formula.js'
import { readBack } from './verify.js'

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
const reductions = ['RANK', 'DET', 'TRN'].map(command => entryKeys(command).join(' '))
const generation = entryKeys('RANM').filter(key => key !== 'alpha').join(' ')

function newTask(intent: string) {
  return {
    intent, steps: [] as string[], completed: 0, writes: [] as Write[], observation: {} as Observation,
    // 单次续算凭据仅在本地内存中持有，不放入复盘、模型上下文或日志。
    continuation: undefined as MatrixContinuation | undefined,
    top: undefined as ObjectRead | undefined, outputs: [] as ObjectOutput[], saved: false,
    uses: [] as ObjectUse[], operations: [] as VerifiedOperation[],
    idle: false, poweredOff: false, obscured: false, busy: false, lost: undefined as Write | undefined,
    before: {} as Observation, samples: 0,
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
    const object = enrichStackResult(result) as ObjectRead
    const value = data.available ? object.formula ?? object.text : undefined
    task.samples = value && task.top && task.top.depth === object.depth && sameObject(task.top, object)
      ? task.samples + 1 : 1
    task.top = object
    current.stack = value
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

function canUseMatrix(task: Task, requested: string[]) {
  const { stack, depth } = task.observation
  // 逐字 ALPHA 和锁定 ALPHA 均可输入命令；只接受确实以生成命令结束的未决操作。
  const previous = task.lost?.requested.filter(key => key !== 'alpha').join(' ')
  if (!task.idle || task.samples < 2 || task.before.depth === undefined || !stack ||
      !previous?.endsWith(generation) || !reductions.includes(requested.join(' '))) return false
  let rows: string[][]
  try { rows = matrixRows(stack) } catch { return false }
  if (rows.length > 10 || rows[0].length > 10 || rows.some(row => row.some(cell => !/^-?\d$/.test(cell)))) return false
  const list = entryKeys('{' + rows.length + ' ' + rows[0].length + '}').join(' ')
  // 同批生成时新增一层。分两批时，本轮已接收的尺寸列表被同尺寸矩阵替换。
  return (depth === task.before.depth + 1 && previous === list + ' ' + generation) ||
    (depth === task.before.depth && previous === generation && task.writes.at(-2)?.accepted.join(' ') === list)
}

// 每个计算器会话各持有一个实例，不持久化或还原机器。这里仅复核现场，续算由执行器处理。
// 隔离网页可共享已消耗版本号，其他待办、现场和操作记录始终按会话创建。
export function createCheckpoint(usedRevisions = new Set<string>()) {
  let task = newTask('')
  const memory = createObjectMemory()
  const sequence = createSequenceMemory()
  // 待澄清任务不导出到客户端，也不覆盖上次执行证据。
  let pending: PendingRequest | undefined
  // 追问保留原话，不保存设备权限。回答问题后必须由本机会话重新核准。
  let question: { original: string; question: string } | undefined
  const handles = new WeakMap<MCPToolHandle, MCPToolHandle>()

  function wrap(mcp: MCPToolHandle): MCPToolHandle {
    const wrapped: MCPToolHandle = {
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
        if (!release && active.lost && !canUseMatrix(active, requested)) throw new Error(uncertain)
        const write: Write = { tool: name, requested, accepted: [], state: 'requested' }
        active.continuation = undefined
        active.writes.push(write)
        active.before = active.observation
        active.observation = {}
        active.samples = 0
        active.top = undefined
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
    handles.set(wrapped, mcp)
    return wrapped
  }

  async function resume(mcp: MCPToolHandle, signal?: AbortSignal) {
    const previous = task
    const host = handles.get(mcp) ?? mcp
    const stop = (reason: string) => ({ canContinue: false, reason })
    if (!previous.intent || previous.busy) return stop('没有可恢复的空闲任务。')
    // 冻结旧证据，不能让复查期间的读回改写对照值。
    const expected = { ...previous.observation }
    const tools = await host.listTools(signal)
    if (!tools.some(tool => tool.name === 'get_status')) return stop('宿主未提供状态，无法核对。')
    const current = await readBack(host, 0, undefined, signal, { timeoutMs: 2000 })
    if (current.pending || current.readbackError || !current.environment) return stop('当前现场不稳定，请稍后重试。')
    const { stackDepth, heldKeys } = current.environment.host
    if (previous !== task || previous.busy || previous.lost || previous.writes.at(-1)?.state === 'unknown') return stop(uncertain)
    if (previous.obscured || heldKeys?.length || !expected.displayText || current.displayText !== expected.displayText ||
        expected.depth === undefined || stackDepth !== expected.depth ||
        (stackDepth && (!expected.stack || (current.stack?.formula ?? current.stack?.text) !== expected.stack))) {
      return stop('现场与检查点不一致或证据不足，不能直接继续。')
    }
    if (expected.printer !== undefined) {
      const paper = await host.callTool('read_printer', {}, signal) as { available: boolean; text?: string }
      if (!paper.available || paper.text?.slice(-2048) !== expected.printer) return stop('纸带已变化，请重新核对。')
    }
    if (previous.writes.at(-1)?.state === 'accepted') return stop('仅确认按键已接收，请先核对执行结果。')
    if (previous.steps.length && previous.completed >= previous.steps.length) return stop('计划已全部完成，无需重发。')
    if (!previous.steps.length && previous.writes.at(-1)?.state === 'verified') return stop('上次操作已验证，无需重发。')
    return { canContinue: true, reason: '现场与检查点一致，没有可安全续算的完整步骤，未发键。' }
  }

  return {
    wrap, resume, sequence,
    // 首个受控写入才替换复盘内容。等待结果期间移除旧的可恢复凭据，异常退出也不能冒用。
    beginSequence(intent: string) {
      pending = undefined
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
    pendingRequest: () => pending && structuredClone(pending),
    setPending(value?: PendingRequest) { pending = value && structuredClone(value) },
    objects: memory.entries,
    matchesTop(expected: ObjectRead) {
      return task.idle && !task.obscured && !task.lost && task.samples >= 2 &&
        !!task.top && task.top.depth === expected.depth && task.observation.depth === expected.depth &&
        sameObject(task.top, expected)
    },
    // 只在当前设备任务验证后开放操作引用。begin 会清除旧关系，失败任务不回退到更早的操作。
    operations: () => structuredClone(task.operations),
    stageOutputs(outputs: ObjectOutput[], uses: ObjectUse[] = []) {
      task.outputs = structuredClone(outputs)
      task.uses = structuredClone(uses)
    },
    begin(intent: string) { sequence.cancel(); pending = undefined; question = undefined; task = newTask(intent) },
    hasContinuation() { return !!task.continuation },
    takeContinuation() {
      const saved = task.continuation
      task.continuation = undefined
      return saved
    },
    setPlan(steps: readonly string[], completed: number, continuation?: MatrixContinuation) {
      if (!Number.isInteger(completed) || completed < 0 || completed > steps.length) throw new RangeError('计划进度超出步骤范围')
      task.steps = [...steps]
      task.completed = completed
      task.continuation = structuredClone(continuation)
    },
    finish(verified: boolean) {
      if (!verified || task.lost) return
      const last = task.writes.at(-1)
      if (last?.state === 'executed') last.state = 'verified'
      if (!task.saved && task.idle && !task.obscured && task.samples >= 2 && task.top &&
          task.top.depth === task.observation.depth && task.completed === task.steps.length) {
        task.operations = memory.remember(task.outputs, task.top, task.uses)
        task.saved = true
      }
    },
    snapshot() {
      const { intent, steps, completed, writes, observation } = task
      return structuredClone({ intent, steps, completed, writes, observation, keys: writes.flatMap(w => w.accepted) })
    },
  }
}

export type Checkpoint = ReturnType<typeof createCheckpoint>
