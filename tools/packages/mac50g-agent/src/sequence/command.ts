import type { HP50gKeyName } from '@mac50g/shared';
import { entryKeys } from '../rpn-entry.js';

export type CommandEffect = 'compute' | 'dup' | 'dup2' | 'swap' | 'over' | 'rot' | 'drop' | 'drop2'
  | 'print' | 'printStack' | 'printScreen';

export interface EncodedCommand {
  name: string;
  keys: string[];
  // 描述栈顶受影响的部分。保留或重排的对象仍须按原身份传递，不能当作新结果。
  inputs: number;
  outputs: number;
  effect: CommandEffect;
}

// 仅适用于 HP 50g ROM 2.15 的 RPN 主栈，命令行为空且无修饰键。编辑中 ENTER、
// 退格、右键和正负键另有含义，不能逐键脱离上下文套用本表。
const shortcuts = new Map<string, HP50gKeyName[]>([
  ['+', ['add']], ['-', ['subtract']], ['*', ['multiply']], ['/', ['divide']], ['^', ['power']],
  ['√', ['squareRoot']], ['SQ', ['leftShift', 'squareRoot']], ['INV', ['reciprocal']], ['NEG', ['negate']],
  ['SIN', ['sine']], ['COS', ['cosine']], ['TAN', ['tangent']],
  ['ASIN', ['leftShift', 'sine']], ['ACOS', ['leftShift', 'cosine']], ['ATAN', ['leftShift', 'tangent']],
  ['EXP', ['leftShift', 'power']], ['LN', ['rightShift', 'power']],
  ['ALOG', ['leftShift', 'exponent']], ['LOG', ['rightShift', 'exponent']],
  ['ABS', ['leftShift', 'divide']],
  ['DUP', ['enter']], ['SWAP', ['right']], ['DROP', ['backspace']],
]);

// 只归并同义符号。FACT 是高级参考手册中 ! 的兼容命令。ADD 逐项相加，不能替换为 +。
const aliases = new Map([['−', '-'], ['×', '*'], ['÷', '/'], ['!', 'FACT']]);
const commands = new Map<string, EncodedCommand>();

function register(names: string[], inputs: number, outputs: number, effect: CommandEffect = 'compute') {
  for (const name of names) {
    const keys = shortcuts.get(name) ?? entryKeys(name);
    commands.set(name, { name, keys, inputs, outputs, effect });
  }
}

// 只收录有固定栈效果的输入路径。能用 ALPHA 拼出一个名字，并不证明 ROM 会执行它。
// 数值指令限受支持的数学对象，不能将程序、图形（如 PICT 上的 NEG）或未核实的名字当数值。
// 已知会主动要求切换模式的路径暂不开放，例如实数 1 的 ARG 会弹出复数模式确认框。
register(['+', '-', '*', '/', '^', 'MOD', 'MIN', 'MAX', 'COMB', 'PERM', 'RND', 'TRNC'], 2, 1);
register(['√', 'SQ', 'INV', 'NEG', 'ABS', 'RE', 'IM', 'CONJ', 'SIN', 'COS', 'TAN',
  'ASIN', 'ACOS', 'ATAN', 'EXP', 'LN', 'ALOG', 'LOG', 'SIGN', 'IP', 'FP', 'CEIL', 'FLOOR', 'FACT'], 1, 1);
// ADD 对应等长列表或列表和标量。DOT、CROSS 校验数组维度。DET、TRACE、矩阵 SQ/INV 要求方阵。
// TRN、TRAN 只准给矩阵值；若给名字，ROM 会原地改写变量且不返回矩阵（高级参考 C673、C666）。
register(['ADD', 'DOT', 'CROSS'], 2, 1);
register(['DET', 'TRACE', 'RANK', 'TRAN', 'TRN'], 1, 1);
// CAS 运算须核实精确和非数值模式。求导还需确认指定或默认自变量未绑定。
register(['GCD', 'LCM', 'DERIV'], 2, 1);
register(['DERVX'], 1, 1);
// IDIV2 对两个整数在非数值、弧度模式下返回第 2 层商和第 1 层余数。
register(['IDIV2'], 2, 2);
// 两者会推进随机状态，另按名称核对授权和次数。RANM 的输入是尺寸列表或矩阵。
register(['RAND'], 0, 1);
register(['RANM'], 1, 1);

register(['DUP'], 1, 2, 'dup');
register(['DUP2'], 2, 4, 'dup2');
register(['SWAP'], 2, 2, 'swap');
register(['OVER'], 2, 3, 'over');
register(['ROT'], 3, 3, 'rot');
register(['DROP'], 1, 0, 'drop');
register(['DROP2'], 2, 0, 'drop2');
// PR1 保留栈顶。PRST 和 PRLCD 不改变栈，却必须分别核对整栈和屏幕打印许可。
register(['PR1'], 1, 1, 'print');
register(['PRST'], 0, 0, 'printStack');
register(['PRLCD'], 0, 0, 'printScreen');

export function encodeCommand(cmd: string): EncodedCommand {
  const command = commands.get(aliases.get(cmd) ?? cmd);
  if (!command) throw new Error('HP 50g RPN 未核实此命令的输入路径或栈效果，不能执行');
  // 返回私有副本，单次预检对键序的修改不能污染后续请求或按键逆查。
  return { ...command, keys: [...command.keys] };
}

export function knownCommands(): EncodedCommand[] {
  return Array.from(commands.keys(), encodeCommand);
}

export function commandPaths(): EncodedCommand[] {
  // 同一命令的快捷键和完整 ALPHA 键序共享一份权限语义。未核实菜单状态时不推测软键含义。
  return knownCommands().flatMap(command => {
    const { name } = command;
    if (shortcuts.has(name) && /^[A-Z]/.test(name)) return [command, { ...command, keys: entryKeys(name) }];
    return [command];
  });
}
