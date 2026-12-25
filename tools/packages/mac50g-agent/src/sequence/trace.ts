import type { ConversationLog } from '../conversation-log.js';
import type { ConversationMessage } from '../providers/provider.js';
import type { SequenceObservation } from './readback.js';
import type { SequenceReply } from './result.js';

type Fields = Record<string, unknown>;
type Outcome = { status: string; error?: { code: string }; [key: string]: unknown };

export function sequenceTrace(log?: ConversationLog, iteration?: number, toolCallId?: string) {
  return log?.trace ? new SequenceTrace(log, iteration, toolCallId) : undefined;
}

// 只投影读回值。设备、锁与纸卷的身份及原始对象都留在授权层，不随调试附件持久化。
export function observedScene(scene: SequenceObservation | undefined) {
  if (!scene) return null;
  const { device, frame, stack, issue } = scene;
  return {
    stack, issue, display: frame?.display ?? null, lcd: frame?.lcd ?? null,
    device: device && { model: device.model, rom: device.rom, modifiers: device.modifiers,
      inputRevision: device.inputRevision, ownerVerified: device.ownerVerified },
  };
}

export class SequenceTrace {
  constructor(private log: ConversationLog, private iteration?: number, private toolCallId?: string) {}

  write(type: 'sequence_stage' | 'agent_decision' | 'mcp_call' | 'device_step',
      stage: string, status: string, fields?: Fields) {
    try {
      // 只交给观察者副本。记录失败或回调改写事件均不能影响本次授权、按键和等待。
      this.log.write(type, { phase: 'agent', iteration: this.iteration, toolCallId: this.toolCallId,
        ...structuredClone(fields), stage, status });
    } catch { /* 不用调试失败替换真实执行结果。 */ }
  }

  decision(stage: string, status: string, fields?: Fields) {
    this.write('agent_decision', stage, status, fields);
  }

  check(stage: string, outcome: object, fields?: Fields) {
    const result = 'result' in outcome ? (outcome as SequenceReply).result : undefined;
    const error = result && result.status !== 'completed' ? result.error : undefined;
    this.write('sequence_stage', stage, error ? result!.status : 'ok',
      error ? { ...fields, error, step: error.step, inputSent: error.inputSent } : fields);
  }

  context(before: ConversationMessage[], after: ConversationMessage[]) {
    if (before === after) return;
    // compactMessages 按引用保留整组工具往返，只新建摘要。序号从 1 开始，与消息列表一致。
    const kept = new Set(after);
    const original = new Map(before.map((m, i) => [m, i + 1]));
    const replaced = before.flatMap((m, i) => kept.has(m) ? [] : [i + 1]);
    this.decision('context_compression', 'ok', {
      beforeCount: before.length, afterCount: after.length,
      kept: after.flatMap(m => original.has(m) ? [original.get(m)] : []), replaced,
      summaries: after.flatMap((m, i) => original.has(m) ? [] : [i + 1]),
      reason: 'retain_recent_turns_and_sequence_receipts',
    });
  }
}

// 直接返回原 Promise，不在取消、落锁和清理之间再插入等待。异常只按本机阶段分类。
export function observeStage<T>(trace: SequenceTrace | undefined, stage: string, run: () => Promise<T>,
    describe?: (value: T) => Outcome, fields?: Fields): Promise<T> {
  if (!trace) return run();
  const start = performance.now();
  trace.write('sequence_stage', stage, 'started', fields);
  function finish({ status, ...data }: Outcome) {
    trace!.write('sequence_stage', stage, status, { ...data, durationMs: Math.round(performance.now() - start) });
  }
  const failed = () => finish({ status: 'error', error: { code: stage + '_failed' } });
  try {
    const result = run();
    void result.then(value => finish(describe?.(value) ?? { status: 'ok' }), failed).catch(() => {});
    return result;
  } catch (error) {
    failed();
    throw error;
  }
}

export function describeScene(scene?: SequenceObservation): Outcome {
  if (scene?.issue === 'shutdown') return { status: 'ok', shutdown: true, scene: observedScene(scene) };
  const code = scene?.issue ?? (!scene?.stack || !scene.frame?.display ? 'incomplete_observation' : undefined);
  return { status: code ? 'error' : 'ok', scene: observedScene(scene), ...(code && { error: { code } }) };
}
