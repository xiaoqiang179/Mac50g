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
import { readOnly } from '../operation-scope.js';
import { sequenceStart } from '../events.js';
import { sequenceDelivery } from './delivery.js';
import type { SequenceTrial } from './dialogue.js';
import { createSequenceLedger, type SequenceLedger } from './ledger.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import { parseSequence, rejected } from './validation.js';

export interface TrialParams extends AssistantParams {
  sequenceTrial: SequenceTrial;
  handbook?: import('../handbook-content.js').HandbookContext;
}

// 各轮都从同一份本机许可派生。即使提供者修改函数入参，也不能替换已签发的目标或设备。
export function createTrialController(params: TrialParams, keys: string[]) {
  const { checkpoint, signal, options, intent } = params;
  const trial = structuredClone(params.sequenceTrial);
  const { revision, task, ready, cas } = trial;
  const prior = checkpoint?.sequenceQuestion();
  const original = task?.permit.intent;
  const bound = original === intent || (prior && original === prior.original + '\n' + intent);
  const access: 'read' | 'write' | 'none' = trial.readOnly ? 'read' : task && bound && !readOnly.test(task.permit.intent) ? 'write' : 'none';
  let initial: SequenceObservation | undefined;
  let ledger: SequenceLedger | undefined;
  let device: MCPToolHandle | undefined;
  let host: MCPToolInfo[] = [];
  let began = false;
  let unavailable = false;
  let stagnant = false;
  const current = () => !!revision?.trim() && isDeepStrictEqual(trial, params.sequenceTrial) &&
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
    if (initial) return initial;
    if (unavailable || access === 'none' || !current() || !ready) return;
    try {
      const scene = await getBaseline();
      if (scene?.stack && scene.frame?.display && !scene.issue && current()) {
        initial = scene;
        if (access === 'write') ledger = createSequenceLedger(scene, authority);
        return initial;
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
        scene = await readSequenceSnapshot(session.tools, { signal });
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
        if (!began && name === 'press_keys') {
          throwIfAborted(signal);
          checkpoint.useSequence(revision);
          checkpoint.begin(original);
          began = true;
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
    const before = ledger?.progress().steps ?? [];
    const delivery = sequenceDelivery(call.id, call.arguments, await run());
    params.log?.write('tool_result', { ...meta, ...delivery.event, durationMs: Date.now() - started });
    params.onEvent?.(delivery.event);
    // 交给检查点的只含已确认操作的名称，不把失败或尚未执行的后缀记为完成。
    if (ledger && (began || !checkpoint)) {
      const progress = ledger.progress();
      // 两段间比较依赖与待录状态，数值相同也可能是真正的新结果。打印和生成另计。
      const prior = before.at(-1);
      const latest = progress.steps.at(-1);
      stagnant = !!prior && !!latest && delivery.event.result.status === 'completed'
        && isDeepStrictEqual(latest.expected, prior.expected) && isDeepStrictEqual(latest.entry, prior.entry)
        && !progress.steps.slice(before.length).some(step => step.print || step.generation !== undefined);
      checkpoint?.setPlan(progress.steps.map(({ op }) => 'cmd' in op ? op.cmd : 'push' in op ? 'push' : 'keys'),
        progress.steps.length);
    }
    return delivery;
  }

  return { current, access, execute, evidence, observe, initial: () => initial,
    stagnant: () => stagnant, blocked: () => unavailable || ledger?.progress().blocked };
}
