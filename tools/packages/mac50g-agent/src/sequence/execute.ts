import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { bindTimeoutSignal } from '../abort.js';
import { CalculatorSession } from '../calculator-session.js';
import { DEFAULT_TIMEOUT_MS, lockTtlMs, MAX_LOCK_TTL_MS } from '../limits.js';
import type { MCPToolHandle } from '../mcp-client.js';
import { startEvidence } from './evidence.js';
import type { SequenceAuthority } from './permissions.js';
import { preflightSequence, type PreparedSequence, type SequenceScene } from './preflight.js';
import { readSequenceSnapshot, type SequenceObservation } from './readback.js';
import type { SequenceReply } from './result.js';
import { runSteps, stopped } from './steps.js';
import { parseSequence, rejected } from './validation.js';

interface AuthorizationState {
  revision: string;
  permit: SequenceAuthority;
  ready: boolean;
  cas?: SequenceScene['cas'];
}

interface Runtime {
  mcp: MCPToolHandle;
  keys: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
  readTimeoutMs?: number;
}

export interface SequenceAuthorization {
  execute(input: unknown, runtime: Runtime): Promise<SequenceReply>;
}

// 同一进程抢占同一设备时直接拒绝，不能排队后在已变化的现场执行旧提案。跨进程由宿主锁仲裁。
const running = new Set<string>();

function sceneFrom(before: SequenceObservation, state: AuthorizationState): SequenceScene | undefined {
  const { device, frame, stack } = before;
  if (before.issue || !device?.ownerVerified || !device.sessionID || device.modifiers !== 0 ||
      !frame?.main || !frame.display || !stack || !before.paper) return;
  return {
    model: device.model, rom: device.rom, ready: state.ready, cas: state.cas,
    header: frame.display.text.split('\n')[0], stack, identities: before.identities,
    screenIdentity: createHash('sha256').update(frame.pixels).digest('hex'),
  };
}

async function locked(plan: PreparedSequence, before: SequenceObservation, current: () => boolean,
    session: CalculatorSession, runtime: Runtime, timeout: number): Promise<SequenceReply> {
  const { signal, keys, readTimeoutMs = 10_000 } = runtime;
  const total = plan.steps.length;
  try {
    await session.lock(lockTtlMs(timeout), signal);
  } catch {
    const cause = signal?.aborted ? stopped(signal) : { code: 'lock_failed', message: '未取得本次输入锁' };
    return rejected(total, null, cause.code, cause.message);
  }
  const tools = session.tools;
  const sessionID = before.device!.sessionID;
  const fresh = await readSequenceSnapshot(tools, { sessionID, signal, timeoutMs: readTimeoutMs })
    .catch(() => undefined);
  if (signal?.aborted) {
    const cause = stopped(signal);
    return rejected(total, null, cause.code, cause.message);
  }
  // 模型思考时不持锁。即使栈和屏幕没变，换纸或重载同一版 ROM 也会使旧授权失效。
  if (!fresh || fresh.issue || !isDeepStrictEqual(before.device, fresh.device) ||
      !isDeepStrictEqual(before.paper, fresh.paper)) {
    return rejected(total, null, fresh?.issue ?? 'stale_snapshot', '设备、纸带或输入状态已改变，无法复核起始现场');
  }
  const evidence = startEvidence(plan, fresh);
  if ('result' in evidence) return evidence;
  return runSteps(plan, evidence, { tools, sessionID, signal, keys, current, readTimeoutMs });
}

/** 一次本机授权对应一份已有的可信现场。控制器可随时撤销，不从模型参数获取版本或额度。 */
export function authorizeSequence(
  observation: SequenceObservation, readState: () => AuthorizationState | undefined,
): SequenceAuthorization {
  const before = structuredClone(observation);
  const state = structuredClone(readState());
  let used = false;
  function current() {
    try {
      return !!state?.revision.trim() && state.ready === true && isDeepStrictEqual(readState(), state);
    } catch { return false; }
  }

  return {
    async execute(input, runtime) {
      const parsed = parseSequence(input);
      if ('result' in parsed) return parsed;
      const total = parsed.steps.length;
      if (used || !state || !current()) {
        return rejected(total, null, 'stale_authority', '本次授权已使用或失效，需要重新核实任务和现场');
      }
      const scene = sceneFrom(before, state);
      if (!scene) return rejected(total, null, 'invalid_baseline', '缺少可验证的初始设备快照');
      const plan = preflightSequence(parsed, state.permit, scene);
      if ('result' in plan) return plan;
      // 一步只有一次现场。两个动作连在一起会把错输的对象先消耗掉，事后无法核对来源；
      // 不擅自拆分或修改模型的步骤，在首键前返回需要调整的位置。
      const packed = plan.steps.find(s => s.actions.length > 1 || (s.actions.length && s.pending));
      if (packed) return rejected(total, packed.step, 'packed_actions', '请将不同录入或命令分步提交，以便逐项核验');
      const checked = startEvidence(plan, before);
      if ('result' in checked) return checked;
      const sessionID = before.device!.sessionID;
      if (running.has(sessionID)) return rejected(total, null, 'device_busy', '此设备已有正在执行的序列');
      if (runtime.signal?.aborted) {
        const cause = stopped(runtime.signal);
        return rejected(total, null, cause.code, cause.message);
      }

      // 在第一个 await 前独占授权。包括锁回执丢失在内，任何不确定状态都不允许自动重放。
      used = true;
      running.add(sessionID);
      const session = new CalculatorSession(runtime.mcp, { stopInputOnRelease: true });
      const timeout = Math.min(runtime.timeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_LOCK_TTL_MS);
      const bound = bindTimeoutSignal(runtime.signal, timeout);
      let reply: SequenceReply;
      let released;
      try {
        reply = await locked(plan, before, current, session, { ...runtime, signal: bound.signal }, timeout);
      } finally {
        bound.dispose();
        try { released = await session.release(); }
        finally { running.delete(sessionID); }
      }
      if (released && !released.unlocked && reply.result.status === 'completed') {
        // 现场已保存，但交还输入权的回执丢失，不能让下一轮立即重新写入。
        return { lcd: reply.lcd, result: {
          ...reply.result, status: 'unknown', executed: total - 1,
          error: { step: total, inputSent: true, code: 'release_unknown',
            message: '已读回末步，但未确认解锁，请勿重复执行' },
        } };
      }
      return reply;
    },
  };
}
