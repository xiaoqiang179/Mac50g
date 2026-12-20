import { sleep } from '../abort.js';
import { parseDisplayHeader } from '../calculator-state.js';
import type { Status } from '../key-readback.js';
import type { ToolCall } from '../providers/provider.js';

export type Execute = (call: ToolCall) => Promise<unknown>;
export type Invoke = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
export type Wake = (status: Status, invoke: Invoke) => Promise<Status>;

export interface ObjectRead {
  available: boolean;
  depth: number;
  objectType?: string;
  text?: string;
  formula?: string;
  nibblesBase64?: string;
}

export interface Display {
  available: boolean;
  text: string;
  height?: number;
  elements?: { x: number; y: number; text: string; selected?: boolean; height?: number; key?: string }[];
}

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export function selected(display: Display) {
  const items = display.elements?.filter(item => item.selected);
  check(items?.length === 1, '无法确定选中项，保留现场');
  return items[0];
}

export function mainScreen(display: Display, exactRPN = true) {
  const header = parseDisplayHeader(display.text);
  const body = display.text.split('\nF1:')[0].trimEnd();
  // 大矩阵和分数跨多行，1: 不在最下方。只接受完整主栈软键，排除底部编辑行与闪烁光标。
  const wrapped = /^1:/m.test(body) && /F1: EDIT.*F2: VIEW.*F6: CLEAR/.test(display.text);
  const draft = display.elements?.some(e => !e.key && !e.x && e.height === 8 && e.y + 16 === display.height &&
    !/^1:/.test(e.text));
  const main = header.mode === 'RPN' ? /^1:/.test(body.split('\n').at(-1)!) || wrapped : header.mode === 'ALG';
  check(main && !draft && /\{[^\n]*\}/.test(body) && !display.elements?.some(e => e.selected) &&
    !/Error:|\bPRG\b|◄\s*$/m.test(body), '不是空闲主界面，暂停计划');
  if (exactRPN) {
    check(header.mode === 'RPN' && header.exact && header.base === 'DEC', '需要精确十进制 RPN 主栈');
  }
  return header;
}

export function identifiable(object: ObjectRead) {
  return object.available && (object.nibblesBase64 || (object.objectType && (object.formula ?? object.text)));
}

export function sameObject(a: ObjectRead, b: ObjectRead) {
  if (!a.available || !b.available || a.objectType !== b.objectType) return false;
  if (a.nibblesBase64 || b.nibblesBase64) return a.nibblesBase64 === b.nibblesBase64 &&
    (a.formula ?? a.text) === (b.formula ?? b.text);
  const text = a.formula ?? a.text;
  return !!text && text === (b.formula ?? b.text);
}

// 仅持有公共工具回调。规划器没有 MCP 句柄，所有读写都受同一会话、预算和授权约束。
export function calculator(invoke: Invoke) {
  async function observe(wake?: Wake) {
    let status = await invoke('get_status') as Status;
    // 仅在已验参计划的首个写步骤显式传入。后续观察和故障复查不会唤醒设备。
    if (status.shutdown === true && wake) status = await wake(status, invoke);
    // 两次读回之间 CPU 可能短暂唤醒。仅在没有待处理按键时重读状态，不重放任何操作。
    for (let i = 0; i < 5 && status.cpuIdle === false && status.keyboardPending === false &&
        !status.shutdown && !status.heldKeys?.length; i++) {
      await sleep(60);
      status = await invoke('get_status') as Status;
    }
    check(status.cpuIdle && status.keyboardPending === false && !status.shutdown && !status.heldKeys?.length,
      '计算器尚未就绪，暂停计划');
    const display = await invoke('read_display_text') as Display;
    check(display.available && display.text, '屏幕不可读，暂停计划');
    return { status, display };
  }

  async function stack(level = 1) {
    const object = await invoke('read_stack', { level }) as ObjectRead;
    check(object.available && object.depth >= level, `无法核实栈第 ${level} 层`);
    return object;
  }

  async function write(name: string, args: Record<string, unknown>) {
    const result = await invoke(name, args) as {
      pending?: boolean; readbackError?: string; cancelled?: boolean; accepted?: string[];
      matched?: boolean | null; display?: Display;
    };
    check(!result.pending && !result.readbackError && !result.cancelled, '按键结果未确定，请核对并且不要重发');
    if (name === 'press_keys') {
      check(result.accepted?.join(' ') === (args.keys as string[]).join(' '), '按键未完整接收');
    }
    if (name === 'enter_number') check(result.matched, '表单回读值不一致');
    check(result.display?.available && result.display.text, '未取得稳定屏幕');
    return result.display;
  }

  return {
    observe, stack,
    press: (...keys: string[]) => write('press_keys', { keys, intervalMs: 300, holdMs: 60 }),
    // 数字和矩阵编辑按数值录入的节奏分批提交，每批仍核对完整按键回执和稳定读屏。
    pressEntry: (keys: string[]) => write('press_keys', { keys, intervalMs: 150, holdMs: 60 }),
    rpn: (value: string) => write('enter_rpn', { value }),
    field: (value: string, x: number, y: number) => write('enter_number', { target: 'field', value, x, y }),
    paper: async () => {
      const paper = await invoke('read_printer') as { available: boolean; text: string; bytes: number };
      check(paper.available && typeof paper.text === 'string' && Number.isInteger(paper.bytes), '无法核对纸带');
      return paper;
    },
  };
}

export type Calculator = ReturnType<typeof calculator>;
