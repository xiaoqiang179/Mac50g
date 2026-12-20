import { sleep, throwIfAborted } from '../abort.js';
import type { ObjectBinding } from '../authorization.js';
import { idleOff, type Status } from '../key-readback.js';
import { noWake, readOnly } from '../operation-scope.js';
import { check, identifiable, sameObject, type Display, type ObjectRead, type Wake } from './observe.js';

// 唤醒属于已授权的写计划，不注册成模型工具。每个执行器只有一次机会，回执不明时也不补按。
export function createWake(
  intent: string, keys: readonly string[], binding: ObjectBinding, signal?: AbortSignal,
): Wake {
  let attempted = false;
  return async (off, invoke) => {
    throwIfAborted(signal);
    check(!attempted && keys.length === 0, '执行期间计算器已关机，停止输入，请核对现场。');
    check(!readOnly.test(intent) && !noWake.test(intent), '本次没有授权开机。');
    check(idleOff(off), '计算器已关机，未确认空闲状态或输入锁，未按 ON。');
    const top = async () => await invoke('read_stack', { level: 1 }) as ObjectRead;
    const status = async () => await invoke('get_status') as Status;
    const previous = off.stackDepth ? await top() : undefined;
    if (off.stackDepth) check(previous && previous.depth === off.stackDepth && identifiable(previous),
      '关机时无法核对原栈顶，未按 ON。');
    const current = await status();
    check(idleOff(current) && current.stackDepth === off.stackDepth,
      '唤醒前设备状态已变化，未按 ON。');

    attempted = true;
    binding.waking = true;
    try {
      const reply = await invoke('press_keys', { keys: ['on'], intervalMs: 300, holdMs: 60 }) as {
        accepted?: string[]; cancelled?: boolean; pending?: boolean;
      };
      check(!reply.cancelled && !reply.pending && reply.accepted?.length === 1 && reply.accepted[0] === 'on',
        '开机按键回执不明，停止操作，不再按 ON。');
    } finally {
      binding.waking = false;
    }

    // ON 已接收后，短暂黑屏只复读。确认两次亮屏且栈未变化后，交给各步骤检查模式和界面。
    let last: string | undefined;
    for (let i = 0; i < 21; i++) {
      if (i) await sleep(100, signal);
      const state = await status();
      check(state.inputLocked === true && state.romLoaded === true && Array.isArray(state.heldKeys) &&
        state.heldKeys.length === 0,
        '开机后输入锁、ROM 或按键状态异常，停止操作。');
      if (state.shutdown !== false || state.cpuIdle !== true || state.keyboardPending !== false) {
        last = undefined;
        continue;
      }
      check(state.stackDepthValid === true && state.stackDepth === off.stackDepth, '开机前后栈深度不同，停止操作。');
      const lcd = await invoke('read_display_text') as Display;
      const text = lcd.available ? lcd.text : undefined;
      if (text && text === last) {
        if (previous) {
          const actual = await top();
          check(actual.depth === state.stackDepth && sameObject(previous, actual), '开机前后栈顶不同，停止操作。');
        }
        return state;
      }
      last = text;
    }
    throw new Error('已按一次 ON，未确认计算器稳定亮屏。请检查设备，不再自动按键。');
  };
}
