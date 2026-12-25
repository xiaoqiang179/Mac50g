import { isDeepStrictEqual } from 'node:util';
import { startEvidence } from './evidence.js';
import { readPaper } from './paper.js';
import type { PreparedSequence } from './preflight.js';
import type { SequenceObservation } from './readback.js';
import { sequenceStackSchema } from './result.js';

// 只接受宿主在本次持锁期间稳定双读的主栈。缺少输入版本的旧现场只能复盘。
// 对象字节能区分内容，却无法识别用户删掉后又重新录入完全相同的值。
function trustedDevice(scene: SequenceObservation) {
  const { device, frame, stack, paper, identities, nibbleCounts } = scene;
  if (scene.issue || !device?.ownerVerified || device.model !== 'HP50g' || device.rom !== '2.15' ||
      !device.sessionID.trim() || device.modifiers !== 0 ||
      device.inputRevision === undefined || !Number.isSafeInteger(device.inputRevision) || device.inputRevision < 0 ||
      device.lastWriteID !== undefined && !device.lastWriteID.trim() ||
      !frame?.main || frame.verifiedEntry || !frame.display || !readPaper(paper) ||
      !stack || !sequenceStackSchema.safeParse(stack).success ||
      identities.length !== stack.depth || nibbleCounts.length !== stack.depth ||
      identities.some(id => !id) || nibbleCounts.some(n => !Number.isSafeInteger(n) || n < 5)) return;
  return device;
}

export function sameSequenceScene(saved: SequenceObservation, fresh: SequenceObservation): boolean {
  const device = trustedDevice(saved);
  if (!device || !isDeepStrictEqual(device, trustedDevice(fresh))) return false;
  // 比对帧缓冲与六个软键，不依赖 PNG 编码器是否生成完全相同的文件。
  return isDeepStrictEqual(saved.stack, fresh.stack) && isDeepStrictEqual(saved.identities, fresh.identities)
    && isDeepStrictEqual(saved.nibbleCounts, fresh.nibbleCounts) && isDeepStrictEqual(saved.paper, fresh.paper)
    && isDeepStrictEqual(saved.frame!.display, fresh.frame!.display)
    && Buffer.from(saved.frame!.pixels).equals(fresh.frame!.pixels);
}

export function reconcileUnknownStep(
  before: SequenceObservation, after: SequenceObservation, attempted: PreparedSequence, writeID: string,
): boolean {
  const prior = trustedDevice(before), latest = trustedDevice(after);
  // 有效回执必须归属于当时唯一的一批键。部分接收、同值重录、旁人打印都不能用来补证。
  if (!prior || !latest || prior.sessionID !== latest.sessionID || !writeID?.trim() ||
      prior.lastWriteID === writeID || latest.lastWriteID !== writeID || attempted.steps.length !== 1) return false;
  const [step] = attempted.steps;
  const [action] = step.actions;
  if (step.step !== 1 || step.entry || step.pending || step.actions.length !== 1 ||
      action.type !== 'cmd' || action.firstStep !== 1 || !isDeepStrictEqual(step.keys, action.command.keys) ||
      !step.keys.length || attempted.keyCount !== step.keys.length ||
      latest.inputRevision! - prior.inputRevision! !== step.keys.length) return false;
  // 只核实原先实际尝试的单步副作用，不把未发送后缀视为成功，不在这里补发按键。
  if (!step.print && step.generation === undefined) return false;
  if (step.generation !== undefined && isDeepStrictEqual(before.identities, after.identities)) return false;
  const evidence = startEvidence(attempted, before);
  return !('result' in evidence) && evidence.record(after)?.result.status === 'completed';
}
