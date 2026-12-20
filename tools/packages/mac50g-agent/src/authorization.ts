import { throwIfAborted } from './abort.js';
import { requireReady } from './key-readback.js';
import type { PrintTarget } from './object-plan.js';
import { entryKeys } from './rpn-entry.js';
import { mayGenerate, negative, noWake, printCommand, printOnly, printScope, readOnly } from './operation-scope.js';
import { sameObject, type ObjectRead } from './planning/observe.js';
import { enrichStackResult } from './stack-formula.js';
import type { MCPToolHandle } from './mcp-client.js';

export class AuthorizationDenied extends Error {}

// 清栈仅由独立的确认流程发起。模型参数、对话历史和用户原话都不能充当绑定现场的批准。
export function denyClearStack(): never {
  throw new AuthorizationDenied('清空栈需要单独确认当前栈和动作。请用户单独发送“清空栈”并在提示中确认，禁止换用其他按键。');
}

interface Display {
  available?: boolean;
  text?: string;
  elements?: { key?: string; text: string }[];
}

const modeCommands = /^(?:RPN|ALG|RAD|DEG|GRAD|DEC|HEX|OCT|BIN|RECT|CYLIN|SPHER|STD|FIX|SCI|ENG|SF|CF|STOF|FLAGS|MODES?)$/;
const destructive = /^(?:PURGE|PGDIR|DEL|DELETE|RESET|RESTORE|INIT|CLALL|ERASEMEM|FORMAT)$/;
const storeCommands = /^(?:STO|STORE|STO[+−\-*/]|DEFINE|DEF|STEQ|INCR|DECR|CRDIR|NEW|STOKEYS)$/;

const modeAliases: Record<string, RegExp> = {
  ALG: /代数模式/, RPN: /逆波兰/, RAD: /弧度/, DEG: /度数|角度制/, GRAD: /梯度/,
  DEC: /十进制/, BIN: /二进制/, HEX: /十六进制/, OCT: /八进制/,
};

function modeAllowed(intent: string, command: string) {
  if (negative.test(intent) || !/(?:切换?|改|设置?|调|打开|进入|switch|set|change|open).{0,15}(?:模式|角度|进制|标志|度数|弧度|精确|近似|逆波兰|RPN|ALG|RAD|DEG|GRAD|DEC|HEX|OCT|BIN|MODE)/i.test(intent)) return false;
  if (command === 'MODE' || command === 'MODES') return true;
  return new RegExp('\\b' + command + '\\b', 'i').test(intent) || !!modeAliases[command]?.test(intent);
}

// 只授权原话明确指定的一个名字。写入前须在现场看到独立的带引号名，不能由模型声明目标。
function checkStore(intent: string, text: string, batch: string[]) {
  const target = /(?:存入|存到|保存为|写入|赋值给|覆盖|store .{1,24} (?:in|as))\s*(?:变量\s*)?['‘“]?([a-z][a-z0-9]*)\b/i;
  const name = target.exec(intent)?.[1];
  const lines = text.split('\nF1:')[0].trimEnd().split('\n');
  const visible = /^1:\s*['‘]([A-Z][A-Z0-9]*)['’]$/.exec(lines.at(-1) ?? '')?.[1];
  const number = /(?:把|将|store)\s*([−+-]?\d+(?:\.\d+)?)\s*(?:存入|存到|保存为|写入|赋值给|in|as)/i.exec(intent)?.[1];
  const value = /^2:\s*(.+)$/.exec(lines.at(-2) ?? '')?.[1];
  // 同批不能先替换待写的名字，再沿用按键前的旧栈授权。
  const isolated = batch.length === 1 || batch.join(' ') === entryKeys('STO').join(' ');
  if (!name || negative.test(intent) || !isolated || visible !== name || (number && number !== value)) {
    throw new AuthorizationDenied('写变量需要明确授权，且栈顶名称须与原题一致。禁止创建或覆盖未授权的变量。');
  }
}

// 与高层 RPN 录入共用键帽映射。ALPHA + store 是字母 K，ALPHA + mode 是 H。
const letters = new Map(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', char => [entryKeys(char)[1]!, char]));
const modifiers = new Set(['leftShift', 'rightShift']);

function* decodedKeys(history: string[], batch: string[], held: ReadonlySet<string>) {
  // 已接收的前缀用于重建跨调用的移位与字母输入。拒绝的批次不会改变后续判定。
  let shift = '';
  let alpha: 'off' | 'once' | 'locked' = 'off';
  let word = '';
  let variables = false;
  const down = new Set<string>();
  const all = history.concat(batch);
  for (const [position, event] of all.entries()) {
    const index = position - history.length;
    // cancel 清除长按，但没有伪造释放按键记录。进入本批次时以实际集合为准。
    if (index === 0) {
      down.clear();
      for (const key of held) down.add(key);
    }
    const key = event.replace(/[↓↑]$/, '');
    if (event.endsWith('↑')) {
      down.delete(key);
      if (shift === key) shift = '';
      continue;
    }
    if (event.endsWith('↓')) down.add(key);
    if (key === 'alpha') {
      if (!event.endsWith('↓')) alpha = alpha === 'off' ? 'once' : alpha === 'once' ? 'locked' : 'off';
      continue;
    }
    if (modifiers.has(key)) { shift = shift === key ? '' : key; continue; }
    const right = shift === 'rightShift' || down.has('rightShift');
    const left = shift === 'leftShift' || down.has('leftShift');
    shift = '';
    const char = !right && !left && (alpha !== 'off' || down.has('alpha')) && letters.get(key);
    if (alpha === 'once' || key === 'enter' || key === 'on') alpha = 'off';
    const printLevel = word === 'PR' && key === 'one' && !left && !right && !char;
    if (char || printLevel) {
      word += char || '1';
      if (index >= 0) yield { index, key, word, left, right, variables };
      continue;
    }
    word = key === 'backspace' ? word.slice(0, -1) : '';
    if (key === 'variables' || key === 'toolbox') variables = key === 'variables';
    if (index >= 0) yield { index, key, left, right, variables, word: '' };
  }
}

async function checkBatch(
  mcp: MCPToolHandle, batch: string[], history: string[], held: ReadonlySet<string>,
  intent: string, signal?: AbortSignal, binding?: ObjectBinding['current'], waking = false,
  nextPrint?: PrintGrant,
) {
  if (readOnly.test(intent)) throw new AuthorizationDenied('本次请求是说明或只读查询，不允许发键。');
  if (!negative.test(intent) && /删除变量|重置内存|清空内存|恢复出厂|\b(?:purge|factory reset)\b/i.test(intent)) {
    throw new AuthorizationDenied('删除变量和重置操作暂不开放。');
  }
  if (batch.includes('on') && noWake.test(intent)) throw new AuthorizationDenied('本次没有授权开机。');
  if (held.has('on') || (held.size && batch.includes('on'))) {
    throw new AuthorizationDenied('不允许使用 ON 组合键重置计算器。');
  }
  if (waking) {
    if (held.size || history.length || batch.length !== 1 || batch[0] !== 'on') {
      throw new AuthorizationDenied('唤醒只允许单独按一次 ON。');
    }
    return 0;
  }
  const scope = printScope(intent);
  const requested = printCommand(scope);
  const single = !binding && printOnly(intent);
  if (single) {
    if (!requested) throw new AuthorizationDenied('请先明确要打印的对象和范围。');
    const paths = [entryKeys(requested)];
    if (requested === 'PRLCD') paths.push(['apps', 'two', 'three']);
    const keys = [...history, ...batch];
    const soft = keys.length === 1 && /^soft[1-6]$/.test(keys[0]);
    if (!soft && !paths.some(path => keys.every((key, i) => path[i] === key))) {
      throw new AuthorizationDenied('只允许打印指定内容，不能先换掉目标或执行其他命令。');
    }
  }
  let prints = 0;
  let screen: Display | undefined;
  let depth: number | undefined;
  async function display() {
    if (!screen) {
      const status = await requireReady(mcp, signal);
      depth = status.stackDepthValid === false ? undefined : status.stackDepth;
      screen = await mcp.callTool('read_display_text', {}, signal) as Display;
      if (!screen || screen.available === false) throw new Error('无法确认当前界面，请先读屏。');
    }
    return screen;
  }

  async function checkCommand(command: string) {
    if (command === 'CLEAR' || command === 'CLST' || command === 'DROPN') denyClearStack();
    if ((command === 'RAND' || command === 'RANM') && !mayGenerate(intent, command)) {
      throw new AuthorizationDenied('本轮未要求生成新的随机对象。请先核对已有对象。');
    }
    if (['PR1', 'PRST', 'PRLCD'].includes(command)) {
      const allowed = binding ? binding.action === 'PR1' && command === 'PR1' && nextPrint &&
        binding.role === nextPrint.role && sameObject(nextPrint.output, binding.output) : requested === command;
      if (!allowed) throw new AuthorizationDenied('未获得打印该内容的明确授权。');
      prints++;
    }
    if (binding && ['RANK', 'DET', 'TRN', 'PR1', 'RANM', 'RAND', 'SWAP'].includes(command)) {
      if (binding.action !== command || batch.join(' ') !== entryKeys(command).join(' ')) {
        throw new AuthorizationDenied('不能更换已授权的动作或重新生成对象。');
      }
      const status = await requireReady(mcp, signal);
      const top = enrichStackResult(await mcp.callTool('read_stack', { level: 1 }, signal)) as ObjectRead;
      if (!top.available || status.stackDepthValid === false || top.depth !== status.stackDepth ||
          !sameObject(top, binding.output)) throw new AuthorizationDenied('操作前对象已变化，停止执行。');
    }
    if (destructive.test(command)) {
      throw new AuthorizationDenied('删除变量和重置操作暂不开放，不可改用其他按键。');
    }
    if (command === 'DROP') {
      await display();
      if (depth === undefined || depth <= 1) denyClearStack();
    }
    if (storeCommands.test(command)) {
      if (command !== 'STO') throw new AuthorizationDenied('未授权创建或改写变量。');
      checkStore(intent, (await display()).text ?? '', batch);
    }
    if (modeCommands.test(command) && !modeAllowed(intent, command)) {
      throw new AuthorizationDenied('本次没有授权修改模式或系统标志。');
    }
  }

  for (const { index, key, word, left, right, variables } of decodedKeys(history, batch, held)) {
    if (word) {
      await checkCommand(word);
      continue;
    }
    if (key === 'backspace' && (right || (!index && history.at(-1) === 'rightShift↑'))) denyClearStack();
    if (key === 'backspace' && !left) {
      const text = (await display()).text ?? '';
      const count = batch.filter(item => item === 'backspace').length;
      if (/^1:/m.test(text) && !/◄\s*$/m.test(text) && (depth === undefined || count >= depth)) denyClearStack();
    }
    if ((key === 'mode' && !left && !right) || (key === 'enter' && held.has('rightShift'))) {
      await checkCommand('MODE');
    }
    if (key === 'store' && !left) await checkCommand('STO');
    if (key === 'two' && left) await checkCommand('DEF');
    if (!/^soft[1-6]$/.test(key)) continue;
    if (variables && left) throw new AuthorizationDenied('VAR 菜单的左移位软键会改写变量，禁止使用快捷写入。');
    if (right || left) continue;
    const f = 'F' + key.at(-1);
    // 菜单可能已在本批次内改变，不使用旧标签批准新的操作。
    if (index > 0) throw new Error(`请将 ${f} 单独发送，以便确认软键功能。`);
    const lcd = await display();
    const labels = lcd.elements?.filter(e => e.key === key).map(e => e.text.trim()) ?? [];
    const label = lcd.text?.match(new RegExp(`\\b${f}:[ \\t]*([^|\\n]+?)(?=\\s+F[1-6]:|[|\\n]|$)`, 'i'))?.[1]?.trim();
    if (label) labels.push(label);
    if (!labels.length || labels.some(item => !item || item.startsWith('['))) {
      throw new Error(`无法确认 ${f} 的当前功能，请先核对软菜单。`);
    }
    if (/Try To Recover Memory\?|Memory Clear|Reset Memory/i.test(lcd.text ?? '')) {
      throw new AuthorizationDenied('不能自动确认内存重置。');
    }
    if (/CALCULATOR MODES/i.test(lcd.text ?? '') && labels.some(item => item === 'OK') &&
        !/确认(?:当前)?表单|confirm (?:the )?form/i.test(intent)) await checkCommand('MODE');
    for (const label of new Set(labels)) {
      const command = label.toUpperCase().replace(/^@|[▶►▸…>]+$/g, '');
      if (single && command !== requested) throw new AuthorizationDenied('软键与获准打印的范围不符。');
      await checkCommand(command);
    }
  }
  return prints;
}

// 本地对象计划先绑定输出顺序和各自的真实值，不能从工具参数或对话历史传入。
interface PrintGrant { role: PrintTarget; output: ObjectRead }
export interface ObjectBinding {
  current?: { action: string; output: ObjectRead; role?: PrintTarget };
  prints?: readonly PrintGrant[];
  waking?: boolean;
}

// 高层录入和原始按键共用这一道检查，整批通过后才交给 MCP。抬键和取消始终可用。
export function guardInput(
  mcp: MCPToolHandle, history: string[], held: ReadonlySet<string>, intent = '', binding?: ObjectBinding,
): MCPToolHandle {
  const printed = new Set<PrintTarget | 'direct'>();
  let grants: readonly PrintGrant[] | undefined;
  let woke = false;
  return {
    listTools: signal => mcp.listTools(signal),
    close: () => mcp.close(),
    async callTool(name, args, signal) {
      const batch = name === 'press_keys' ? args.keys as string[] :
        name === 'hold_key' && args.down ? [String(args.key)] : undefined;
      if (batch) {
        const waking = binding?.waking === true;
        if ((waking && name !== 'press_keys') || (woke && batch.includes('on'))) {
          throw new AuthorizationDenied('不能重复唤醒或长按 ON。');
        }
        // 保留真实按键记录。只有本地核准的开机前缀不参与后续打印命令的匹配。
        if (binding?.prints && !grants) grants = structuredClone(binding.prints);
        const current = binding?.current;
        const prints = await checkBatch(mcp, batch, woke && history[0] === 'on' ? history.slice(1) : history,
          held, intent, signal, current, waking, grants?.[printed.size]);
        if (waking) woke = true;
        if (prints) {
          const role = current?.role ?? 'direct';
          if (prints !== 1 || printed.has(role) || printed.has('direct') || (grants && role === 'direct')) {
            throw new AuthorizationDenied('本轮已请求打印，请读回纸带，勿重发。');
          }
          // 发送前消耗当前目标的权限。丢包和取消都不能把它退回。
          printed.add(role);
        }
      }
      throwIfAborted(signal);
      return mcp.callTool(name, args, signal);
    },
  };
}
