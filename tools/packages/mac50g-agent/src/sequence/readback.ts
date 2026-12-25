import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { decodeStackObject } from '@mac50g/shared';
import { z } from 'zod';
import { abortable, sleep, throwIfAborted } from '../abort.js';
import { idleOff, type Status } from '../key-readback.js';
import type { MCPToolHandle } from '../mcp-client.js';
import { readSequenceDisplay, type SequenceDisplay } from './display.js';
import { readPaper, type PaperSnapshot } from './paper.js';
import type { SequenceStack } from './result.js';

export const MAX_STACK_DEPTH = 256;
export const MAX_STACK_NIBBLES = 262_144;
const rawLevels = z.array(z.object({
  level: z.int().positive(), nibbleCount: z.int().min(5).max(MAX_STACK_NIBBLES),
  nibblesBase64: z.string().max(Math.ceil(MAX_STACK_NIBBLES / 3) * 4),
})).max(MAX_STACK_DEPTH);
const capture = z.object({
  available: z.boolean(), reason: z.string().optional(), depth: z.int().nullable(),
  levels: z.unknown(), display: z.unknown(), printer: z.unknown(),
});
const shutdown = capture.extend({
  available: z.literal(false), reason: z.literal('shutdown'), depth: z.null(), levels: z.tuple([]),
  shutdownIdentities: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(MAX_STACK_DEPTH),
});

// 旧宿主仍可做只读检查。只有宿主实际核验了本次令牌和 ROM 的快照才可供序列执行。
const device = z.object({
  sessionID: z.string().trim().min(1), model: z.literal('HP50g'), rom: z.literal('2.15'),
  ownerVerified: z.literal(true), modifiers: z.int().min(0).max(7),
  // 无计数的旧宿主仍可执行单轮操作，不能据此确认跨轮现场。
  inputRevision: z.int().nonnegative().optional(), lastWriteID: z.string().min(1).optional(),
});
type Device = z.infer<typeof device>;

interface Sample {
  device?: Device;
  frame: SequenceDisplay | null;
  paper: PaperSnapshot | null;
  objects: string[] | null;
  shutdownIdentities?: string[];
  issue?: string;
}

export interface SequenceObservation {
  device?: Device;
  frame: SequenceDisplay | null;
  paper: PaperSnapshot | null;
  stack: SequenceStack | null;
  identities: string[];
  nibbleCounts: number[];
  issue?: string;
}

function failure(issue: string): SequenceObservation {
  return { stack: null, identities: [], nibbleCounts: [], frame: null, paper: null, issue };
}

function validateLayers(value: unknown, depth: number): string[] | null {
  if (!Array.isArray(value) || value.length !== depth || depth > MAX_STACK_DEPTH) return null;
  const levels = rawLevels.safeParse(value);
  if (!levels.success) return null;
  const objects: string[] = [];
  let remaining = MAX_STACK_NIBBLES;
  for (const { level, nibbleCount, nibblesBase64 } of levels.data) {
    if (level !== objects.length + 1 || nibbleCount > remaining ||
        nibblesBase64.length !== Math.ceil(nibbleCount / 3) * 4) return null;
    const raw = Buffer.from(nibblesBase64, 'base64');
    if (raw.length !== nibbleCount || raw.toString('base64') !== nibblesBase64 || raw.some(b => b > 15)) return null;
    objects.push(nibblesBase64);
    remaining -= nibbleCount;
  }
  return objects;
}

function sample(data: z.infer<typeof capture>, depth: number, expectedInput?: string): Sample {
  const frame = readSequenceDisplay(data.display, expectedInput);
  const paper = readPaper(data.printer);
  const objects = data.available && data.depth === depth ? validateLayers(data.levels, depth) : null;
  // 未读到的层不能降级成 unknown。弹窗期间即使宿主读到了对象，也不能当作用户栈。
  const issue = !frame?.display ? 'missing_display' : expectedInput && !frame.verifiedEntry ? 'entry_mismatch'
    : !frame.main && !frame.verifiedEntry ? 'not_main_stack'
    : !objects ? (data.reason === 'depth_limit' || data.reason === 'nibble_limit' ? data.reason : 'incomplete_stack')
    : !paper ? 'unavailable_paper' : undefined;
  return { frame, paper, objects, issue };
}

function decode({ frame, paper, objects, issue, device, shutdownIdentities }: Sample): SequenceObservation {
  // 关机时没有可核实的主屏。摘要仅供审阅和唤醒核对，不解码为用户栈。
  if (shutdownIdentities) return { ...failure('shutdown'), identities: shutdownIdentities, paper, device };
  if (!objects || (!frame?.main && !frame?.verifiedEntry) || issue === 'entry_mismatch') return { ...failure(issue!), frame, paper };
  // 先逐字节比较两次快照，再解码。对象标识只用于本机跨步核验，不向模型传原始字节。
  const identities = objects.map(value => createHash('sha256').update(value, 'base64').digest('hex'));
  const nibbleCounts = objects.map(value => Buffer.byteLength(value, 'base64'));
  const levels = objects.map((value, i) => ({
    level: i + 1, ...(decodeStackObject(value) ?? { type: 'unknown' as const, value: null }),
  }));
  return { frame, paper, identities, nibbleCounts, stack: { depth: levels.length, levels }, issue, device };
}

function state(s: Status | null, passive: boolean, power?: ReadOptions['power']) {
  if (!s || s.romLoaded !== true) return 'device_unavailable';
  if (s.shutdown === true && (passive || power)) {
    if (idleOff(s, !passive)) return power === 'waking' ? 'busy' : 'shutdown';
    // 取锁会投递取消旧输入的消息。等 worker 排空后再判断，不能在消息尚未处理时发 ON。
    if (s.inputLocked === !passive && Array.isArray(s.heldKeys) && !s.heldKeys.length &&
        (s.keyboardPending === true || s.cpuIdle === false)) return 'busy';
  }
  if (s.shutdown !== false) return 'device_unavailable';
  if (s.inputLocked !== !passive) return passive ? 'device_busy' : 'lock_lost';
  if (s.cpuIdle !== true || s.keyboardPending !== false || !Array.isArray(s.heldKeys) || s.heldKeys.length) return 'busy';
  if (s.stackDepthValid !== true || !Number.isSafeInteger(s.stackDepth) || s.stackDepth! < 0) return 'invalid_depth';
}

interface ReadOptions {
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
  sessionID?: string;
  expectedInput?: string;
  passive?: boolean;
  power?: 'review' | 'waking';
}

export async function readSequenceSnapshot(
  mcp: Pick<MCPToolHandle, 'callTool'>,
  { timeoutMs = 5000, intervalMs = 100, signal, sessionID, expectedInput, passive = false, power }: ReadOptions = {},
): Promise<SequenceObservation> {
  throwIfAborted(signal);
  // 只读请求不占用输入锁，也不可用来给执行器提供起始授权。
  if (passive && (sessionID || expectedInput || power)) return failure('invalid_snapshot');
  const timeout = AbortSignal.timeout(timeoutMs);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const read = (name: string) => {
    throwIfAborted(stop);
    return abortable(mcp.callTool(name, {}, stop), stop);
  };
  let previous: Sample | undefined;
  let issue = 'unstable_snapshot';
  try {
    for (;;) {
      const before = await read('get_status') as Status;
      // ON 入队后允许短暂黑屏。一旦见到亮屏，再关机必须停止，不能重试按键。
      if (power === 'waking' && before?.shutdown === false) power = undefined;
      const problem = state(before, passive, power);
      const off = !passive && problem === 'shutdown';
      if (problem && problem !== 'busy' && !off) return failure(problem);
      if (problem !== 'busy') {
        const value = await read('read_stack_snapshot');
        const raw = capture.safeParse(value);
        const after = await read('get_status') as Status;
        const end = state(after, passive, power);
        if (end !== 'busy' && end !== problem) return failure(off || end === 'shutdown' ? 'device_changed' : end!);
        if (!raw.success) return failure('invalid_snapshot');
        const identity = device.safeParse(value);
        // 不得把其他持锁者或新 ROM 的画面、对象、纸带附到旧任务的失败回执中。
        if (sessionID !== undefined && (!identity.success || identity.data.sessionID !== sessionID)) {
          return failure('device_changed');
        }
        if (end !== 'busy' && before.stackDepth === after.stackDepth && raw.data.reason !== 'busy') {
          let next: Sample;
          if (off) {
            const asleep = shutdown.safeParse(value);
            const paper = readPaper(raw.data.printer);
            if (!asleep.success || !paper || !identity.success || identity.data.modifiers !== 0 ||
                identity.data.inputRevision === undefined || asleep.data.shutdownIdentities.length !== after.stackDepth) {
              return failure('unverified_shutdown');
            }
            next = { paper, frame: null, objects: null, shutdownIdentities: asleep.data.shutdownIdentities };
          } else next = sample(raw.data, after.stackDepth!, expectedInput);
          if (!passive && identity.success) next.device = identity.data;
          if (previous && isDeepStrictEqual(previous, next)) return decode(next);
          previous = next;
          issue = 'unstable_snapshot';
        } else previous = undefined;
      } else {
        previous = undefined;
        issue = problem;
      }
      await sleep(intervalMs, stop);
    }
  } catch {
    // 调用方取消原样传播。断线或超时不使用单次读到的旧现场，更不能回退到逐层拼接。
    throwIfAborted(signal);
    return failure(timeout.aborted ? issue : 'read_failed');
  }
}
