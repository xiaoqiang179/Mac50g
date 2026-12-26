import { isDeepStrictEqual } from 'node:util';
import type { SequenceTask } from '../task-verification.js';
import { knownCommands, type EncodedCommand } from './command.js';
import { requiresCAS } from './effects.js';
import { compileSequence } from './compile.js';
import { MAX_SEQUENCE_STEPS, type SequenceInput, type SequenceStep } from './input.js';
import type { SequenceAuthority, ValueRef } from './permissions.js';
import { previewEffects, verifyEffects, type ReviewScene, type SequenceScene } from './preflight.js';
import type { SequenceReply } from './result.js';
import { proposedInputs, type InputGrant } from './source.js';
import type { SequenceTrace } from './trace.js';
import { rejected } from './validation.js';

export interface SequenceProposal {
  intent: string;
  wake?: true;
  // Show only new steps and effects for supplemental review. Compute result levels for the whole task.
  completedSteps?: number;
  steps: SequenceStep[];
  task: SequenceTask;
  operations: string[];
  goals: string[];
  prints: string[];
  generations: string[];
  preservedDepth: number;
}

export interface SequenceReview {
  // Host configuration only. Approval is required before writing and
  // never replaces a fresh state and step check.
  confirm(proposal: SequenceProposal, signal: AbortSignal): Promise<boolean>;
  cas?: SequenceScene['cas'];
}

const outsideReview = (cmd: EncodedCommand) => cmd.effect === 'printStack' || cmd.effect === 'printScreen';

// Derive stack effects from the preflight table. Expose the proposal scope without grants, reference steps,
// or local variable names.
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
    '只回顾上次操作用 read_recap。查询当前状态或需要现场对象时用 read_calculator。用户要求执行且输入齐全才提交完整序列供一次审阅。',
    '遵守用户对唤醒、打印和随机生成的限制。若禁止唤醒，先被动读屏。只读或禁止唤醒且已关机时，用 finish_task 申报空列表和零打印，不能提交操作。',
    '其余关机情形仅可提交无需旧栈的操作。开机由本机另行核对并纳入审阅，不能自行提交 ON。',
    '现有层必须保持原值与顺序。按栈效果逐步核对本题新增层数、结果层序、打印对象、顺序和份数，勿留下多余副本。',
    '提交前检查各动作的前置条件和时机，包括动作之间的先后要求。不能只看输出排列或最终状态。',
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
    stack: SequenceAuthority['stack'] = [], trace?: SequenceTrace, prior?: SequenceAuthority): SequenceProposal | SequenceReply {
  const total = input.steps.length;
  if (intent.length > 8000 || input.steps.some(step => 'push' in step && step.push.length > 1024)) {
    return rejected(total, null, 'review_limit', '无法完整展示本次输入。');
  }
  const wake = 'shutdown' in scene;
  const maxKeys = Math.min(wake ? 1023 : 1024, prior?.maxKeys ?? 1024);
  const inputs = proposedInputs(input.steps);
  const compiled = compileSequence(input, inputs, maxKeys);
  trace?.check('compile', compiled, 'result' in compiled ? undefined : { keyCount: compiled.keyCount });
  if ('result' in compiled) return compiled;
  const packed = compiled.steps.find(s => s.actions.length > 1 || (s.actions.length && s.pending));
  if (packed) return rejected(total, packed.step, 'packed_actions', '请将不同录入或命令分步提交。');
  const actions = compiled.steps.flatMap(step => step.actions);
  const generations = actions.flatMap(a => a.type === 'cmd' &&
    (a.command.name === 'RANM' || a.command.name === 'RAND') ? [a.command.name] : []) as ('RANM' | 'RAND')[];
  // Review each random generation. Printing the stack or screen and
  // overwriting existing objects need separate authority.
  if (actions.some(a => a.type === 'cmd' &&
      outsideReview(a.command)) || stack.some(g => g.access !== 'read')) {
    return rejected(total, null, 'unreviewable', '本次操作超出旧栈或打印审阅范围。');
  }
  const permit: SequenceAuthority = { intent, inputs, generations, maxKeys, maxDepth: 256, maxElements: 256, stack };
  const effects = previewEffects(input, permit, scene);
  trace?.check('permissions', effects, { generations, existingLevels: stack.map(s => s.level) });
  if ('result' in effects) return effects;
  permit.prints = effects.prints;
  const prepared = verifyEffects(input, permit, scene);
  trace?.check('review', prepared, { printCount: effects.prints.length });
  if ('result' in prepared) return prepared;
  const preservedDepth = wake ? scene.depth : scene.stack.depth;
  const goals = prepared.final.slice(0, prepared.final.length - preservedDepth);
  if (!goals.length && !effects.prints.length) return rejected(total, null, 'empty_goal', '没有可核验的输出目标。');
  const operations = input.steps.map(s => 'push' in s ? 'PUSH ' + s.push : 'cmd' in s ? s.cmd : s.keys.join(' '));
  const render = (ref: ValueRef) => describe(ref, inputs, scene);
  const results = goals.map(render);
  const prints = effects.prints.map(p => p.kind === 'object' ? render(p.target) : p.kind);
  const generated = prepared.generated.map(render);
  if (prior) {
    // Identical generation requests differ only in ordinal. Keep argument provenance and random IDs to
    // distinguish different dimensions.
    const sources = prepared.generated.map(ref => 'cmd' in ref ? render({ ...ref, generation: undefined }) : render(ref));
    const repeated = (items: string[], count = 0) => items.slice(count).some(item => items.slice(0, count).includes(item));
    if (repeated(prints, prior.prints?.length) || repeated(sources, prior.generations?.length)) {
      return rejected(total, null, 'replayed_effect', '补充操作会重复已核实的打印或随机生成。');
    }
  }
  if ([...operations, ...results, ...prints, ...generated].join('\n').length > 8192) {
    return rejected(total, null, 'review_limit', '完整操作和目标超过展示上限。');
  }
  return { intent, ...(wake && { wake: true as const }), steps: structuredClone(input.steps),
    task: { permit, goals }, operations, goals: results, prints, generations: generated, preservedDepth };
}

// Use completed steps only in cumulative preflight. Never resend them or expand old
// stack rights or the key budget spent on wake.
export function draftSupplement(task: SequenceTask, done: SequenceStep[], input: SequenceInput, scene: SequenceScene,
    trace?: SequenceTrace): SequenceProposal | SequenceReply {
  const { permit } = task;
  const total = input.steps.length;
  if (!done.length || done.length + total > MAX_SEQUENCE_STEPS) {
    return rejected(total, null, 'step_budget', '补充操作超出整题步数上限。');
  }
  if (isDeepStrictEqual(input.steps, done)) {
    return rejected(total, null, 'replayed_sequence', '补充提案不能重新提交已完成的序列。');
  }
  const combined = draftSequence(permit.intent, { steps: [...done, ...input.steps] }, scene,
    permit.stack, trace, permit);
  if ('result' in combined) {
    const result = combined.result;
    if (result.status !== 'rejected') throw Error('补充预检不能执行设备操作');
    const { step, code, message } = result.error;
    return rejected(total, step && step > done.length ? step - done.length : null, code, message);
  }
  const printed = permit.prints ?? [];
  const generated = permit.generations ?? [];
  return { ...combined, completedSteps: done.length, steps: structuredClone(input.steps),
    operations: combined.operations.slice(done.length), prints: combined.prints.slice(printed.length),
    generations: combined.generations.slice(generated.length) };
}
