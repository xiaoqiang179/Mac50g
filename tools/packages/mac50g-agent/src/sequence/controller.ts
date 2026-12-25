import { isDeepStrictEqual } from 'node:util';
import { abortable, throwIfAborted } from '../abort.js';
import type { AssistantParams } from '../assistant.js';
import { CalculatorSession } from '../calculator-session.js';
import { sequenceExecutor } from '../execution.js';
import { lockTtlMs } from '../limits.js';
import { checkProvider, ModelError } from '../providers/models.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { MCPToolInfo, ToolCall } from '../providers/provider.js';
import { sequenceGoals } from '../task-verification.js';
import { restoreSequence, type SequenceTurn } from '../resume.js';
import { sameSequenceScene } from './reconcile.js';
import { readOnly } from '../operation-scope.js';
import { sequenceStart } from '../events.js';
import { sequenceDelivery } from './delivery.js';
import type { SequenceTrial } from './dialogue.js';
import { createSequenceLedger, type SequenceLedger } from './ledger.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import { parseSequence, rejected } from './validation.js';

export interface TrialParams extends AssistantParams {
  sequenceTrial: SequenceTrial;
  turn: SequenceTurn;
  handbook?: import('../handbook-content.js').HandbookContext;
}

// 各轮都从同一份本机许可派生。即使提供者修改函数入参，也不能替换已签发的目标或设备。
export function createTrialController(params: TrialParams, keys: string[]) {
  const { checkpoint, signal, options, intent, turn } = params;
  const trial = structuredClone(params.sequenceTrial);
  const { revision, task, ready, cas } = trial;
  const prior = checkpoint?.sequenceQuestion();
  const original = task?.permit.intent;
  const bound = original === intent || (prior && original === prior.original + '\n' + intent);
  const access: 'read' | 'write' | 'none' = trial.readOnly ? 'read' : task && bound && !readOnly.test(task.permit.intent) ? 'write' : 'none';
  let initial: SequenceObservation | undefined;
  let ledger: SequenceLedger | undefined;
  let observed: SequenceObservation | undefined;
  let device: MCPToolHandle | undefined;
  let host: MCPToolInfo[] = [];
  let began = !!turn.resume;
  let unavailable = false;
  let stagnant = false;
  const seen = new Set<string>();
  function stateOf(steps: import('./ledger.js').SequenceProgress['steps']) {
    const latest = steps.at(-1);
    const effects = steps.filter(step => step.print || step.generation !== undefined).length;
    return JSON.stringify([latest?.expected, latest?.entry, effects]);
  }
  const current = () => turn.current() && !!revision?.trim() && isDeepStrictEqual(trial, params.sequenceTrial) &&
    !signal?.aborted && (began || access !== 'write' || !checkpoint?.sequenceUsed(revision));
  const authority = () => task && current() && access === 'write'
    ? { revision, ready, cas, permit: task.permit } : undefined;

  async function connect() {
    if (device) return device;
    throwIfAborted(signal);
    checkProvider(params.provider, true);
    const client = await abortable(params.openCalculator(signal), signal);
    host = await abortable(client.listTools(signal), signal);
    device = client;
    return client;
  }

  async function observe() {
    if (observed) return observed;
    if (unavailable || access === 'none' || !current() || !ready) return;
    try {
      const scene = await getBaseline();
      if (scene?.stack && scene.frame?.display && !scene.issue && current()) {
        if (turn.reference && !sameSequenceScene(turn.reference, scene)) return;
        const restored = turn.resume && restoreSequence(turn.resume, scene);
        if (turn.resume && !restored) return;
        initial = turn.resume?.initial ?? scene;
        if (access === 'write') ledger = createSequenceLedger(initial, authority, restored);
        observed = scene;
        // 未知步骤补证成功时先封存已消费额度，模型截断后再次恢复也只复核该现场。
        if (restored) {
          seen.add(stateOf(restored.steps));
          checkpoint?.saveSequence({ trial, initial, progress: restored, verified: false });
        }
        return observed;
      }
    } catch (error) {
      throwIfAborted(signal);
      if (error instanceof ModelError) throw error;
    }
    // 锁、解锁或稳定读回失败后，不能缓存半份现场，也不允许重新索取执行提案。
    unavailable = true;
  }

  async function getBaseline() {
    const client = await connect();
    if (access === 'read') {
      return readSequenceSnapshot(client, { signal, passive: true });
    } else {
      // 只为取基线短暂加锁，发给模型前必须确认解锁。真正写入时执行器将再加锁比对。
      const session = new CalculatorSession(client);
      await session.lock(lockTtlMs(options?.timeoutMs), signal);
      let released, scene;
      try {
        const sessionID = (turn.resume?.progress.snapshot ?? turn.reference)?.device?.sessionID;
        scene = await readSequenceSnapshot(session.tools, { signal, sessionID });
      } finally {
        released = await session.release();
      }
      if (released?.unlocked && scene.device?.ownerVerified && scene.frame?.main) return scene;
    }
  }

  function track(client: MCPToolHandle, original: string): MCPToolHandle {
    if (!checkpoint) return client;
    const tracked = checkpoint.wrap(client);
    return {
      listTools: signal => client.listTools(signal),
      close: () => client.close(),
      callTool(name, args, signal) {
        // 预检与重新落锁也会读取现场。第一笔写入前，旧任务和待澄清问题都必须原样保留。
        if (name === 'press_keys') {
          throwIfAborted(signal);
          if (!current()) throw Error('任务已失效');
          if (!began) {
            checkpoint.useSequence(revision);
            checkpoint.beginSequence(original);
            began = true;
          } else {
            // 任何新写入前撤回旧进度，直至本次执行返回可信回执。
            checkpoint.sequence.discard();
          }
        }
        return (began ? tracked : client).callTool(name, args, signal);
      },
    };
  }

  function evidence() {
    if (!initial?.stack || initial.issue || !current()) return;
    if (access === 'read') return { levels: initial.stack.levels, prints: 0 };
    if (task && ledger) return sequenceGoals(task, initial, ledger.progress());
  }

  async function execute(call: ToolCall, iteration: number) {
    const event = sequenceStart(call.id, call.arguments);
    const input = parseSequence(call.arguments);
    const meta = { phase: 'agent', iteration };
    const started = Date.now();
    params.onEvent?.(event);
    params.log?.write('tool_start', { ...meta, ...event });
    const run = async () => {
      if ('result' in input) return input;
      const total = input.steps.length;
      if (!ledger) await observe();
      if (unavailable) return rejected(total, null, 'baseline_unavailable', '无法核实设备现场或输入锁，已停止。');
      const sequence = ledger?.authorization();
      if (!sequence || !device || !task || evidence()) {
        return rejected(total, null, 'no_authority', '没有有效的本轮写入许可或目标已完成。');
      }
      const executor = sequenceExecutor({ ...params, mcp: track(device, task.permit.intent) }, host, keys, sequence);
      if (!executor.tools.length) return rejected(total, null, 'missing_tools', '宿主缺少序列执行能力。');
      return executor.execute({ ...call, arguments: input });
    };
    const delivery = sequenceDelivery(call.id, call.arguments, await run());
    params.log?.write('tool_result', { ...meta, ...delivery.event, durationMs: Date.now() - started });
    params.onEvent?.(delivery.event);
    // 交给检查点的只含已确认操作的名称，不把失败或尚未执行的后缀记为完成。
    if (ledger && initial && turn.current() && (began || !checkpoint)) {
      const progress = ledger.progress();
      const latest = progress.steps.at(-1);
      if (latest && delivery.event.result.status === 'completed') {
        // 比较所有已完成段的终点，防止跨段来回换栈。按依赖而非数值判等，打印和生成另计。
        const state = stateOf(progress.steps);
        stagnant = seen.has(state);
        seen.add(state);
      }
      if (delivery.event.result.status !== 'rejected') {
        if (delivery.event.result.status === 'interrupted' && delivery.event.result.error.inputSent === false &&
            ['timeout', 'cancelled'].includes(delivery.event.result.error.code)) progress.blocked = false;
        checkpoint?.saveSequence({ trial, initial, progress, verified: false });
      }
    }
    return delivery;
  }

  return { current, access, execute, evidence, observe, initial: () => observed, progress: () => ledger?.progress(),
    stagnant: () => stagnant, blocked: () => unavailable || ledger?.progress().blocked };
}
