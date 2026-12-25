import { sizePattern } from '../planning/matrix-literal.js';
import type { SequenceTask } from '../task-verification.js';
import { compileSequence } from './compile.js';
import { parseLiteral, type SequenceInput, type SequenceStep } from './input.js';
import type { SequenceAuthority, ValueRef } from './permissions.js';
import { preflightSequence, previewEffects, type SequenceScene } from './preflight.js';
import type { SequenceReply } from './result.js';
import { validSource, type InputGrant } from './source.js';
import { rejected } from './validation.js';

export interface SequenceProposal {
  intent: string;
  steps: SequenceStep[];
  task: SequenceTask;
  operations: string[];
  goals: string[];
  prints: string[];
}

export interface SequenceReview {
  // 仅本机可配置。确认前没有任何写权限，确认也不能替代再次核实设备和输入来源。
  confirm(proposal: SequenceProposal, signal: AbortSignal): Promise<boolean>;
  cas?: SequenceScene['cas'];
}

const decimal = /[+−-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+−-]?\d+)?/g;
const sizes = new RegExp(sizePattern.source, 'gi');
const nested = /\[\[(?:[^\[\]]|\]\s*,?\s*\[)*\]\]|\[[^\[\]]+\]|\{[^{}]+\}|\([^()]+\)/g;
const algebraic = /'[^'\n]+'|[a-zA-Z\d.()+−×÷*^/²³-]+(?: *[+−×÷*^/-] *[a-zA-Z\d.()+−×÷*^/²³-]+)*/g;

// 只在本机原话中定位字面量。候选不是许可，必须由原有校验器重新核实边界、等价和不重复使用。
function locate(intent: string, input: SequenceInput): InputGrant[] {
  const values = new Set(input.steps.flatMap(step => 'push' in step ? [step.push] : []));
  const raw = input.steps.some(step => 'keys' in step);
  const grants: InputGrant[] = [];
  function offer(value: string, text: string, start: number) {
    const grant: InputGrant = { value, source: { kind: 'user', text, start } };
    if (validSource(intent, grant)) grants.push(grant);
  }
  if (raw) {
    for (const m of intent.matchAll(decimal)) {
      values.add(m[0]);
      if (/^[+−-]/.test(m[0])) values.add(m[0].slice(1));
    }
    for (const m of intent.matchAll(nested)) if (parseLiteral(m[0])) values.add(m[0]);
  }
  if (values.size > 128) return [];
  for (const value of values) {
    // 允许减号和负号使用不同字形。数组空白、复数和维度按完整对象匹配。
    const source = intent.replaceAll('−', '-');
    const spelling = value.replaceAll('−', '-');
    for (let i = source.indexOf(spelling); i >= 0; i = source.indexOf(spelling, i + spelling.length)) {
      offer(value, intent.slice(i, i + value.length), i);
    }
    const alternatives = value.startsWith("'") ? [algebraic] : value.startsWith('{') ? [sizes, nested]
      : /^[[(]/.test(value) ? [nested] : [];
    for (const pattern of alternatives) {
      for (const m of intent.matchAll(pattern)) if (m[0] !== value) offer(value, m[0], m.index);
    }
  }
  return grants;
}

function describe(ref: ValueRef, inputs: readonly InputGrant[], scene: SequenceScene): string {
  if ('input' in ref) return inputs[ref.input - 1].value;
  if ('level' in ref) return 'L' + ref.level + ' [' + scene.stack.levels[ref.level - 1].value + ']';
  return ref.cmd + '(' + ref.args.map(x => describe(x, inputs, scene)).join(', ') + ')' +
    (ref.generation ? '#' + ref.generation : '') + (ref.output ? '[' + ref.output + ']' : '');
}

export function draftSequence(intent: string, input: SequenceInput, scene: SequenceScene,
    stack: SequenceAuthority['stack'] = []): SequenceProposal | SequenceReply {
  const total = input.steps.length;
  if (intent.length > 8000 || input.steps.some(step => 'push' in step && step.push.length > 1024)) {
    return rejected(total, null, 'review_limit', '无法完整展示本次输入。');
  }
  const maxKeys = 1024;
  const candidates = locate(intent, input);
  const compiled = compileSequence(input, intent, candidates, maxKeys);
  if ('result' in compiled) return compiled;
  const packed = compiled.steps.find(s => s.actions.length > 1 || (s.actions.length && s.pending));
  if (packed) return rejected(total, packed.step, 'packed_actions', '请将不同录入或命令分步提交。');
  const actions = compiled.steps.flatMap(step => step.actions);
  const generations = actions.flatMap(a => a.type === 'cmd' &&
    (a.command.name === 'RANM' || a.command.name === 'RAND') ? [a.command.name] : []) as ('RANM' | 'RAND')[];
  // 只保留这份草稿实际使用的出处。不能借人审批准重复生成、丢弃旧值或打印整个旧栈。
  const inputs = actions.flatMap(a => a.type === 'push' ? [candidates[a.index]] : []);
  if (generations.length > 1 || actions.some(a => a.type === 'cmd' &&
      ['printStack', 'printScreen'].includes(a.command.effect)) || stack.some(g => g.access !== 'read')) {
    return rejected(total, null, 'unreviewable', '无法确认本次生成次数、旧栈或打印范围。');
  }
  const permit: SequenceAuthority = { intent, inputs, generations, maxKeys, maxDepth: 256, maxElements: 256, stack };
  const effects = previewEffects(input, permit, scene);
  if ('result' in effects) return effects;
  permit.prints = effects.prints;
  const prepared = preflightSequence(input, permit, scene);
  if ('result' in prepared) return prepared;
  const final = prepared.steps.at(-1)!.expected;
  const goals = final.slice(0, final.length - scene.stack.depth);
  if (!goals.length && !effects.prints.length) return rejected(total, null, 'empty_goal', '没有可核验的输出目标。');
  const operations = input.steps.map(s => 'push' in s ? 'PUSH ' + s.push : 'cmd' in s ? s.cmd : s.keys.join(' '));
  const render = (ref: ValueRef) => describe(ref, inputs, scene);
  const results = goals.map(render);
  const prints = effects.prints.map(p => p.kind === 'object' ? render(p.target) : p.kind);
  if ([...operations, ...results, ...prints].join('\n').length > 8192) {
    return rejected(total, null, 'review_limit', '完整操作和目标超过展示上限。');
  }
  return { intent, steps: structuredClone(input.steps), task: { permit, goals }, operations, goals: results, prints };
}
