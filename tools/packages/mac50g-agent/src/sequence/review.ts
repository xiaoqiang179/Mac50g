import type { SequenceTask } from '../task-verification.js';
import { knownCommands, type EncodedCommand } from './command.js';
import { requiresCAS } from './effects.js';
import { compileSequence } from './compile.js';
import type { SequenceInput, SequenceStep } from './input.js';
import type { SequenceAuthority, ValueRef } from './permissions.js';
import { previewEffects, verifyEffects, type ReviewScene, type SequenceScene } from './preflight.js';
import type { SequenceReply } from './result.js';
import { proposedInputs, type InputGrant } from './source.js';
import type { SequenceTrace } from './trace.js';
import { rejected } from './validation.js';

export interface SequenceProposal {
  intent: string;
  wake?: true;
  steps: SequenceStep[];
  task: SequenceTask;
  operations: string[];
  goals: string[];
  prints: string[];
}

export interface SequenceReview {
  // 仅本机可配置。确认前没有任何写权限，确认也不能替代再次核实设备和获准步骤。
  confirm(proposal: SequenceProposal, signal: AbortSignal): Promise<boolean>;
  cas?: SequenceScene['cas'];
}

const outsideReview = (cmd: EncodedCommand) => cmd.effect === 'printStack' || cmd.effect === 'printScreen';

// 从预检使用的命令表生成栈效果。只告知可提案范围，不传递主机权限、参考步骤或现场变量名。
export function reviewGuidance(cas: SequenceScene['cas']) {
  const groups = new Map<string, string[]>();
  for (const cmd of knownCommands()) {
    if (outsideReview(cmd) || (requiresCAS(cmd.name) && cas?.numeric !== false)) continue;
    const effect = cmd.inputs + '→' + cmd.outputs;
    if (!groups.has(effect)) groups.set(effect, []);
    groups.get(effect)!.push(cmd.name);
  }
  return [
    '收到待办和回复时先用 resolve_turn 判断关系。只有 continue 能沿用待办原话。按题意选择参数，常量、单位换算和必要的重复录入都应在提案中明确列出。',
    '主栈就绪由本机核对。只有用户要求读现场或题目需要已有对象时才用 read_calculator。输入齐全则直接提交完整序列供一次审阅。',
    '关机时只读不会唤醒。无需旧栈的操作仍可提交序列，开机由本机另行核对并纳入审阅，不能自行提交 ON。',
    '现有层必须保持原值与顺序。按栈效果逐步核对本题新增层数、结果层序、打印对象、顺序和份数，勿留下多余副本。',
    'cmd 限以下命令，按受影响的输入层数→输出层数分组。打印保留栈顶。具体对象和模式仍需预检。',
    ...Array.from(groups, ([effect, names]) => effect + '  ' + names.join(' ')),
  ].join('\n');
}

function describe(ref: ValueRef, inputs: readonly InputGrant[], scene: ReviewScene): string {
  if ('input' in ref) return inputs[ref.input - 1].value;
  if ('level' in ref) {
    if ('shutdown' in scene) throw Error('关机提案不能引用旧栈');
    return 'L' + ref.level + ' [' + scene.stack.levels[ref.level - 1].value + ']';
  }
  return ref.cmd + '(' + ref.args.map(x => describe(x, inputs, scene)).join(', ') + ')' +
    (ref.generation ? '#' + ref.generation : '') + (ref.output ? '[' + ref.output + ']' : '');
}

export function draftSequence(intent: string, input: SequenceInput, scene: ReviewScene,
    stack: SequenceAuthority['stack'] = [], trace?: SequenceTrace): SequenceProposal | SequenceReply {
  const total = input.steps.length;
  if (intent.length > 8000 || input.steps.some(step => 'push' in step && step.push.length > 1024)) {
    return rejected(total, null, 'review_limit', '无法完整展示本次输入。');
  }
  const wake = 'shutdown' in scene;
  const maxKeys = wake ? 1023 : 1024;
  const inputs = proposedInputs(input.steps);
  const compiled = compileSequence(input, inputs, maxKeys);
  trace?.check('compile', compiled, 'result' in compiled ? undefined : { keyCount: compiled.keyCount });
  if ('result' in compiled) return compiled;
  const packed = compiled.steps.find(s => s.actions.length > 1 || (s.actions.length && s.pending));
  if (packed) return rejected(total, packed.step, 'packed_actions', '请将不同录入或命令分步提交。');
  const actions = compiled.steps.flatMap(step => step.actions);
  const generations = actions.flatMap(a => a.type === 'cmd' &&
    (a.command.name === 'RANM' || a.command.name === 'RAND') ? [a.command.name] : []) as ('RANM' | 'RAND')[];
  // 录入值交给用户审阅，旧栈、随机生成和打印范围仍须独立检查。
  if (generations.length > 1 || actions.some(a => a.type === 'cmd' &&
      outsideReview(a.command)) || stack.some(g => g.access !== 'read')) {
    return rejected(total, null, 'unreviewable', '无法确认本次生成次数、旧栈或打印范围。');
  }
  const permit: SequenceAuthority = { intent, inputs, generations, maxKeys, maxDepth: 256, maxElements: 256, stack };
  const effects = previewEffects(input, permit, scene);
  trace?.check('permissions', effects, { generations, existingLevels: stack.map(s => s.level) });
  if ('result' in effects) return effects;
  permit.prints = effects.prints;
  const prepared = verifyEffects(input, permit, scene);
  trace?.check('review', prepared, { printCount: effects.prints.length });
  if ('result' in prepared) return prepared;
  const { final } = prepared;
  const goals = final.slice(0, final.length - (wake ? scene.depth : scene.stack.depth));
  if (!goals.length && !effects.prints.length) return rejected(total, null, 'empty_goal', '没有可核验的输出目标。');
  const operations = input.steps.map(s => 'push' in s ? 'PUSH ' + s.push : 'cmd' in s ? s.cmd : s.keys.join(' '));
  const render = (ref: ValueRef) => describe(ref, inputs, scene);
  const results = goals.map(render);
  const prints = effects.prints.map(p => p.kind === 'object' ? render(p.target) : p.kind);
  if ([...operations, ...results, ...prints].join('\n').length > 8192) {
    return rejected(total, null, 'review_limit', '完整操作和目标超过展示上限。');
  }
  return { intent, ...(wake && { wake: true as const }), steps: structuredClone(input.steps),
    task: { permit, goals }, operations, goals: results, prints };
}
