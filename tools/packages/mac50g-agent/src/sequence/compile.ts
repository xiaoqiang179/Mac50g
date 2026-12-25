import { AuthorizationDenied, denyClearStack } from '../authorization.js';
import { commandPaths, encodeCommand, type EncodedCommand } from './command.js';
import type { SequenceStep } from './input.js';
import { encodeObject, type EncodedObject } from './object.js';
import type { SequenceReply } from './result.js';
import type { InputGrant } from './source.js';
import { parseSequence, rejected } from './validation.js';

// 记录效果发生的位置。拆成多步的 ALPHA 或数字输入只在完整序列结束时产生栈效果。
export type Action = { firstStep: number } & (
  | { type: 'push'; object: EncodedObject; index: number }
  | { type: 'cmd'; command: EncodedCommand }
);

export interface CompiledStep {
  step: number;
  op: SequenceStep;
  keys: string[];
  actions: Action[];
  // 跨步原始输入尚未提交的部分，不能仅凭用户栈未变就继续。
  pending?: string[];
}
export interface CompiledSequence { steps: CompiledStep[]; keyCount: number }

type Path = { keys: string[] } & ({ object: EncodedObject } | { command: EncodedCommand });

function paths(grants: readonly InputGrant[]) {
  const choices: Path[] = commandPaths().map(command => ({ command, keys: command.keys }));
  for (const value of new Set(grants.map(g => g.value))) {
    // 只接受可信对象经同一编码器得到的完整键序。不能把任意命令行按 ENTER 切开再猜含义。
    try {
      const object = encodeObject(value);
      choices.push({ keys: object.keys, object });
    } catch {
      // 不可编码的授权值也不能用原始按键录入。直接 push 会定位到具体的编码错误。
    }
  }
  return choices;
}

const clear = new Set(['CLEAR', 'CLST', 'DROPN']);
const maxKeysPerStep = 256; // 与 MCP press_keys 的单次接收上限一致，不能替模型拆步。

export function compileSequence(
  input: unknown, grants: readonly InputGrant[], maxKeys: number,
): CompiledSequence | SequenceReply {
  const parsed = parseSequence(input);
  if ('result' in parsed) return parsed;
  const total = parsed.steps.length;
  if (!Number.isSafeInteger(maxKeys) || maxKeys < 1) return rejected(total, null, 'key_budget', '本次没有可用按键预算');
  const steps: CompiledStep[] = [];
  // 续做会从头编译已执行前缀和新后缀。按批准顺序逐项匹配，不能用同一项重放或换值。
  let nextInput = 0;
  function take(value: string) {
    if (grants[nextInput]?.value !== value) throw new AuthorizationDenied('录入值、顺序或次数与本次操作清单不符。');
    return nextInput++;
  }
  let choices: Path[] | undefined;
  let partial: string[] = [];
  let firstStep = 0;
  let keyCount = 0;
  for (const [i, op] of parsed.steps.entries()) {
    const step = i + 1;
    const actions: Action[] = [];
    let keys: string[];
    try {
      if ('push' in op) {
        const object = encodeObject(op.push);
        keys = object.keys;
        actions.push({ type: 'push', firstStep: step, object, index: take(object.text) });
      } else if ('cmd' in op) {
        if (clear.has(op.cmd)) denyClearStack();
        const command = encodeCommand(op.cmd);
        keys = command.keys;
        actions.push({ type: 'cmd', firstStep: step, command });
      } else {
        keys = op.keys;
        if (keys.length > maxKeysPerStep) return rejected(total, step, 'key_budget', '单步按键超过设备上限');
        choices ??= paths(grants);
        for (const key of keys) {
          if (!partial.length) firstStep = step;
          if (key === 'backspace' && partial.at(-1) === 'rightShift') denyClearStack();
          partial.push(key);
          const candidates = choices.filter(p => partial.every((k, j) => p.keys[j] === k));
          if (!candidates.length) throw new Error('无法确定原始键序的效果');
          const matches = candidates.filter(p => p.keys.length === partial.length);
          if (!matches.length) continue;
          // 不同写法可能映射到同一键序，只能取清单中当前这一项。
          const match = matches.find(p => 'command' in p || p.object.text === grants[nextInput]?.value);
          if (!match) throw new AuthorizationDenied('按键录入与本次操作清单不符。');
          if (matches.length !== candidates.length || matches.length > 1 && matches.some(p => 'command' in p)) {
            throw new Error('同一键序对应多个操作，无法确定效果');
          }
          if ('command' in match) actions.push({ type: 'cmd', firstStep, command: match.command });
          else actions.push({ type: 'push', firstStep, object: match.object, index: take(match.object.text) });
          partial = [];
        }
        // 后续 push/cmd 都假设从空命令行开始。不得让移位、字母锁或残留编辑改变它们的效果。
        const next = parsed.steps[i + 1];
        if (partial.length && (!next || !('keys' in next))) throw new Error('原始键序尚未完整提交，不能继续');
      }
    } catch (error) {
      const code = error instanceof AuthorizationDenied ? 'unauthorized' :
        'cmd' in op ? 'unsupported_command' : 'push' in op ? 'unsupported_object' : 'unsafe_keys';
      return rejected(total, step, code, error instanceof Error ? error.message : '无法确认录入效果');
    }
    keyCount += keys.length;
    if (keys.length > maxKeysPerStep || keyCount > maxKeys) return rejected(total, step, 'key_budget', '按键超过单步或整段预算');
    steps.push({ step, op, keys, actions, ...(partial.length ? { pending: [...partial] } : {}) });
  }
  return { steps, keyCount };
}
