import { isDeepStrictEqual } from 'node:util';
import { abortable, throwIfAborted } from '../abort.js';
import type { AssistantParams } from '../assistant.js';
import { CalculatorSession } from '../calculator-session.js';
import { lockTtlMs } from '../limits.js';
import { checkProvider, ModelError } from '../providers/models.js';
import type { MCPToolHandle } from '../mcp-client.js';
import type { MCPToolInfo, ToolCall } from '../providers/provider.js';
import { sequenceGoals, type SequenceEvidence } from '../task-verification.js';
import { restoreSequence, type SequenceTurn } from '../resume.js';
import { sameSequenceScene } from './reconcile.js';
import { createToolExecutor, supportsSequence } from '../tool-executor.js';
import { sequenceStart } from '../events.js';
import { sceneFrom } from './execute.js';
import { draftSequence, draftSupplement, type SequenceProposal } from './review.js';
import type { SequenceReply } from './result.js';
import { sequenceDelivery } from './delivery.js';
import { observeExecution, observeMCP } from './device-trace.js';
import type { SequenceTrial } from './dialogue.js';
import { createSequenceLedger, type SequenceLedger } from './ledger.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import { describeScene, observeStage, sequenceTrace, type SequenceTrace } from './trace.js';
import { parseSequence, rejected } from './validation.js';
import { wakeForReview } from './wake.js';

export interface TrialParams extends AssistantParams {
  sequenceTrial: SequenceTrial;
  turn: SequenceTurn;
  handbook?: import('../handbook-content.js').HandbookContext;
}

// 各轮都从同一份本机许可派生。即使提供者修改函数入参，也不能替换已签发的目标或设备。
export function createTrialController(params: TrialParams, keys: string[]) {
  const { checkpoint, signal, options, intent, turn } = params;
  const trial = structuredClone(params.sequenceTrial);
  const { revision, ready, cas } = trial;
  const review = params.sequenceReview;
  const open = !!review && !turn.resume;
  let task = trial.task;
  let activeIntent = intent;
  let approved = trial.reviewedSteps;
  const prior = checkpoint?.sequenceQuestion();
  const original = task?.permit.intent;
  const bound = original === intent || (prior && original === prior.original + '\n' + intent);
  // 普通会话只开放提案入口。写入权由用户确认后的 task 和固定步骤共同限定。
  const access = open ? 'write' : trial.readOnly ? 'read' : task && bound ? 'write' : 'none';
  let initial: SequenceObservation | undefined;
  let ledger: SequenceLedger | undefined;
  let observed: SequenceObservation | undefined;
  let device: MCPToolHandle | undefined;
  let host: MCPToolInfo[] = [];
  let began = !!turn.resume;
  let unavailable = false;
  let supplementAttempted = false;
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

  async function connect(trace?: SequenceTrace) {
    if (device) return observeMCP(device, trace);
    throwIfAborted(signal);
    checkProvider(params.provider, true);
    const client = await observeStage(trace, 'connect', () => abortable(params.openCalculator(signal), signal));
    host = await observeStage(trace, 'list_tools', () => abortable(client.listTools(signal), signal),
      tools => ({ status: 'ok', tools: tools.map(t => t.name) }));
    device = client;
    return observeMCP(client, trace);
  }

  async function observe(trace = sequenceTrace(params.log)) {
    if (observed) {
      trace?.write('sequence_stage', 'baseline', 'cached');
      return observed;
    }
    if (unavailable || access === 'none' || !current() || !ready) {
      trace?.write('sequence_stage', 'baseline', 'rejected', { access, ready, unavailable });
      return;
    }
    try {
      const scene = await getBaseline(trace);
      if (open && scene?.issue === 'shutdown' && current()) {
        // 只给新提案审阅。不得把关机摘要当成读屏结果或恢复旧任务的依据。
        initial = scene;
        return;
      }
      if (scene?.stack && scene.frame?.display && !scene.issue && current()) {
        if (turn.reference && !sameSequenceScene(turn.reference, scene)) {
          trace?.decision('reference_check', 'rejected', { error: { code: 'reference_changed' } });
          return;
        }
        const restored = turn.resume && restoreSequence(turn.resume, scene);
        if (turn.resume) trace?.decision('restore', restored ? 'ok' : 'rejected', {
          confirmedSteps: restored?.steps.length, uncertain: !!turn.resume.progress.uncertain,
          ...(!restored && { error: { code: 'restore_failed' } }),
        });
        if (turn.resume && !restored) return;
        initial = turn.resume?.initial ?? scene;
        if (access === 'write' && task) ledger = createSequenceLedger(initial, authority, restored);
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

  async function readDisplay(trace?: SequenceTrace) {
    if (!open) return observe(trace);
    // 被动检查不抢锁。这一帧只供答复，后续提案必须另外取得受保护的现场。
    const client = await connect(trace);
    const scene = await observeStage(trace, 'passive_read',
      () => readSequenceSnapshot(client, { signal, passive: true }), describeScene);
    if (current() && (scene.issue === 'shutdown' || scene.stack && !scene.issue)) return scene;
  }

  async function getBaseline(trace?: SequenceTrace) {
    const client = await connect(trace);
    if (access === 'read') {
      return observeStage(trace, 'passive_read', () => readSequenceSnapshot(client, { signal, passive: true }), describeScene);
    } else {
      // 只为取基线短暂加锁，发给模型前必须确认解锁。真正写入时执行器将再加锁比对。
      const session = new CalculatorSession(client);
      await observeStage(trace, 'baseline_lock', () => session.lock(lockTtlMs(options?.timeoutMs), signal));
      let released, scene;
      try {
        const sessionID = (turn.resume?.progress.snapshot ?? turn.reference)?.device?.sessionID;
        scene = await observeStage(trace, 'baseline_read', () => readSequenceSnapshot(session.tools, {
          signal, sessionID, power: open ? 'review' : undefined,
        }),
          snapshot => snapshot.issue || snapshot.device?.ownerVerified ? describeScene(snapshot)
            : { status: 'error', error: { code: 'owner_unverified' } });
      } finally {
        released = await observeStage(trace, 'baseline_unlock', () => session.release(),
          result => result?.unlocked ? { status: 'ok', ...result } : { status: 'unknown', error: { code: 'unlock_unknown' } });
      }
      if (released?.unlocked && scene.device?.ownerVerified && (scene.frame?.main || scene.issue === 'shutdown')) return scene;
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

  function evidence(): SequenceEvidence | undefined {
    if (!initial?.stack || initial.issue || !current()) return;
    if (access === 'read') return { levels: initial.stack.levels, prints: 0, display: !!initial.frame?.display };
    if (!task || !ledger) return;
    const progress = ledger.progress();
    // 有的补充步骤会恢复原先的栈形。不能因为前缀已满足同一终态就跳过未执行的已审步骤。
    if (approved && progress.steps.length !== approved.length) return;
    return sequenceGoals(task, initial, progress);
  }

  async function execute(call: ToolCall, iteration: number, supplement = false) {
    const trace = sequenceTrace(params.log, iteration, call.id);
    const event = sequenceStart(call.id, call.arguments);
    const input = parseSequence(call.arguments);
    let wake: 'sent' | 'unknown' | undefined;
    const meta = { phase: 'agent', iteration };
    const started = Date.now();
    params.onEvent?.(event);
    params.log?.write('tool_start', { ...meta, ...event });
    trace?.check('schema', input);
    const run = async () => {
      if ('result' in input) return input;
      const total = input.steps.length;
      if (!ledger) await observe(trace);
      if (supplement && (!open || !review || !approved || !task || !ledger || !evidence() ||
          supplementAttempted || unavailable)) {
        return rejected(total, null, 'no_authority', '没有可供补充审阅的已确认任务。');
      }
      if (open && review && (!task || supplement) && initial && !unavailable) {
        const scene = initial.issue === 'shutdown' ? { shutdown: true as const, depth: initial.identities.length }
          : sceneFrom(initial, { ready, cas });
        // 审阅可能持续很久。缺少单调输入计数时，屏幕相同也无法排除移除后按原值重录。
        if (!scene || initial.device?.inputRevision === undefined) return rejected(total, null, 'invalid_baseline', '无法确认设备的完整现场。');
        const prefix = supplement ? ledger?.progress() : undefined;
        let proposal: SequenceProposal | SequenceReply;
        if (supplement) {
          supplementAttempted = true;
          if (!task || !approved || !prefix || 'shutdown' in scene) {
            return rejected(total, null, 'invalid_baseline', '补充操作缺少已确认的前缀。');
          }
          proposal = draftSupplement(task, approved, input, scene, trace);
        } else {
          proposal = draftSequence(activeIntent, input, scene, [], trace);
        }
        const previous = !supplement ? checkpoint?.sequence.latest() : undefined;
        // 仅允许复制或读取仍在原位且来自同一已核实任务的新增层。每轮重新审阅，不能继承旧打印权限。
        if ('result' in proposal && previous?.verified && sameSequenceScene(previous.progress.snapshot, initial)) {
          const n = previous.trial.task?.goals.length ?? 0;
          const refs = initial.identities.slice(0, n).map((identity, i) => ({ level: i + 1, identity, access: 'read' as const }));
          if (refs.length) {
            trace?.decision('retry_draft', 'retry', { reason: 'verified_stack_reference', levels: refs.map(r => r.level) });
            proposal = draftSequence(activeIntent, input, scene, refs, trace);
          }
        }
        trace?.check('draft', proposal);
        if ('result' in proposal) return proposal;
        // 等待用户时不持锁。评审器只收到副本，回调不能改写步骤或增加授权。
        const draft = proposal;
        const reply = await observeStage(trace, 'approval',
          () => abortable(review.confirm(structuredClone(draft), signal ?? new AbortController().signal), signal),
          approved => ({ status: approved === true ? 'ok' : 'rejected', approved: approved === true }),
          { operations: draft.operations, goals: draft.goals, prints: draft.prints, completedSteps: draft.completedSteps,
            generations: draft.generations, preservedDepth: draft.preservedDepth, wake: draft.wake });
        if (reply !== true || !current()) {
          if (reply === true) trace?.decision('approval', 'rejected', { error: { code: 'stale_authority' } });
          unavailable = true;
          return rejected(total, null, 'review_declined', supplement
            ? '补充操作未获确认，未发送补充按键。' : '本次操作未获确认，未发送按键。');
        }
        if (draft.wake) {
          // 仅此处能消耗单次开机许可。无回执或复核失败均封锁本轮，不进入模型补救。
          unavailable = true;
          if (began || initial.issue !== 'shutdown' || !device || !supportsSequence(host)) {
            return rejected(total, null, 'wake_unavailable', '无法确认本次开机许可或宿主能力。');
          }
          const awake = await wakeForReview({
            before: initial, client: track(device, activeIntent), keys, signal, trace, current,
          });
          if ('code' in awake && awake.code === 'wake_unknown') wake = 'unknown';
          else if (keys.length) wake = 'sent';
          if ('code' in awake) return rejected(total, null, awake.code, awake.message);
          if (!current()) return rejected(total, null, 'stale_authority', '任务已失效，未执行计算。');
          initial = observed = awake;
          unavailable = false;
        }
        // 新确认覆盖整题的累计效果。用已核实的快照接续，发键仍严格限于刚批准的后缀。
        approved = prefix ? [...prefix.steps.map(s => s.op), ...proposal.steps] : proposal.steps;
        task = proposal.task;
        ledger = createSequenceLedger(initial, authority, prefix);
      }
      if (approved && !isDeepStrictEqual(input.steps, approved.slice(ledger?.progress().steps.length ?? 0))) {
        return rejected(total, null, 'different_steps', '只能提交已核准且尚未完成的原始步骤。');
      }
      if (unavailable) return rejected(total, null, 'baseline_unavailable', '无法核实设备现场或输入锁，已停止。');
      const sequence = ledger?.authorization();
      if (!sequence || !device || !task || evidence()) {
        return rejected(total, null, 'no_authority', '没有有效的本轮写入许可或目标已完成。');
      }
      const executor = createToolExecutor(host, {
        sequence: observeExecution(sequence, trace), mcp: track(device, task.permit.intent),
        keys, signal, timeoutMs: options?.timeoutMs,
      });
      if (!executor.tools.length) return rejected(total, null, 'missing_tools', '宿主缺少序列执行能力。');
      return executor.execute({ ...call, arguments: input });
    };
    const delivery = sequenceDelivery(call.id, call.arguments, await run(), wake);
    // 开机后真实模式不符也必须停止，不能再按“尚未写入”让模型重提。
    if (wake && delivery.event.result.status === 'rejected') unavailable = true;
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
        const record = approved ? { ...trial, task, reviewedSteps: approved } : trial;
        checkpoint?.saveSequence({ trial: record, initial, progress, verified: false });
      }
    }
    return delivery;
  }

  function joinPending() {
    if (!open || !prior || observed || task) return;
    activeIntent = prior.original + '\n' + intent;
  }

  return { current, get access() { return access; }, readDisplay, joinPending, execute, evidence, observe,
    request: () => task?.permit.intent ?? activeIntent, initial: () => observed, progress: () => ledger?.progress(),
    stagnant: () => stagnant, blocked: () => unavailable || ledger?.progress().blocked };
}
