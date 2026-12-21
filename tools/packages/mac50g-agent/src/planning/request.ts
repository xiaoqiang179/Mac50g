import { z } from 'zod';
import { mayGenerate, needsSeparateAuthorization, negative, printCommand, printScope, readOnly, splitPrint } from '../operation-scope.js';
import { validateSlots } from './grounding.js';
export { matrixRows } from './matrix-literal.js';
import { delegated } from './dialogue.js';
import { supportsPlot } from './plot.js';
import { catalog, queryCatalog, type Action } from './catalog.js';
import { retrieve, type Understanding } from './intent.js';

const source = z.enum(['stack', 'previous']).describe('stack 须原文明确引用栈顶，previous 为上一步实际输出');
const size = z.int().min(1).max(10);
const numeric = z.string().regex(/^[+−-]?\d+(?:\.\d+)?$/).max(100);
export const definitions = {
  mode: z.strictObject({ action: z.literal('mode'), target: z.enum(['RPN', 'ALG']) }),
  RANM: z.strictObject({ action: z.literal('RANM'), rows: size, cols: size }),
  matrix: z.strictObject({ action: z.literal('matrix'), value: z.string().max(200).describe('原文中的整数矩阵') }),
  lim: z.strictObject({ action: z.literal('lim'), expression: z.string().max(128), variable: z.literal('X'), point: numeric }),
  integral: z.strictObject({ action: z.literal('integral'), expression: z.literal('X^2'), lower: numeric, upper: numeric }),
  RANK: z.strictObject({ action: z.literal('RANK'), source }),
  TRN: z.strictObject({ action: z.literal('TRN'), source }),
  DET: z.strictObject({ action: z.literal('DET'), source }),
  PR1: z.strictObject({ action: z.literal('PR1'), source }),
  tvm: z.strictObject({ action: z.literal('tvm'), value: numeric }),
  plot: z.strictObject({
    action: z.literal('plot'), expression: z.enum(['X^2', 'SIN(X)']),
    xMin: numeric, xMax: numeric, yMin: numeric, yMax: numeric,
  }).describe('逐项使用原文边界，只有明确委托的字段可采用给定的已核实默认值'),
  window: z.strictObject({ action: z.literal('window'), value: numeric }),
  explore: z.strictObject({ action: z.literal('explore'), query: z.string().trim().min(1).max(128) })
    .describe('L3 最后一步，用原题片段查手册并重读现场，依据返回值规划下一步'),
} satisfies Record<Action | 'explore', z.ZodObject>;

export type Step = z.infer<typeof definitions[keyof typeof definitions]>;
export type Command = Extract<Step, { source: string }>;

// 模型可能只提交了原题的前半段。最终核对累计完成的命令，不能把 RPN 等环境提示算成待执行步骤。
export function missingActions(original: string, steps: readonly Step[]) {
  const positive = original.replace(/(?:不要|不必|不用|无需|不求|不打印|(?<![分特])别|勿|禁止|without|don't|do not)[^,，。；！\n]*/gi, '');
  const words = new Set(positive.toLowerCase().match(/[a-z][a-z0-9]*/g));
  const done = new Set(steps.map(step => step.action));
  return queryCatalog(positive)
    .filter(c => {
      if (c.id === 'matrix') return true;
      if (c.id === 'RANM') return mayGenerate(positive, c.id);
      // 检索允许子串，验收则要求完整的命令或操作词，避免把 determine 认作 DET。
      return c.level === 'L2' && c.keywords.some(term =>
        /^[a-z]/i.test(term) ? words.has(term.toLowerCase()) : positive.includes(term));
    })
    .filter(c => !done.has(c.id))
    .map(c => c.id);
}

// 模式切换必须有独立的操作授权，提到当前模式不能视为同意变更。
function modeAllowed(text: string, target: string) {
  const matches = [...text.matchAll(/(?:切换?|改|设置?|调|switch|set)\s*(?:到|为|成|至|to)?\s*(RPN|ALG|逆波兰|代数模式)/gi)];
  return !negative.test(text) && matches.length === 1 &&
    target === (/RPN|逆波兰/i.test(matches[0][1]) ? 'RPN' : 'ALG');
}

// 原文控制权限。检索词只召回定义，不授予模式变更、对象消耗或打印权限。
export function checkSource(facts: Understanding, step: Step, goal?: number) {
  const original = facts.turns?.[0] ?? facts.original;
  if (step.action === 'explore') return facts.original.includes(step.query);
  if (readOnly.test(original) || needsSeparateAuthorization(original)) return false;
  if ('source' in step) {
    if (step.action === 'PR1') return printCommand(printScope(original)) === 'PR1';
    if (step.source === 'stack' && !/栈顶|stack top/i.test(original)) return false;
    const source = goal ? facts.goals[goal - 1]?.source : original;
    const mentions = source?.split(/[，,。；;！!\n]/).filter(part => queryCatalog(part).some(c => c.id === step.action));
    // 消耗现有栈值需要独立授权。新建中间对象的后续语义由模型确定，明示操作仍逐项核对。
    if (!mentions?.length && source && step.source === 'previous' && goal) {
      return !negative.test(source) && !missingActions(source, [step]).length;
    }
    return !!mentions?.length && mentions.every(part => !negative.test(part));
  }
  if (step.action === 'RANM' && !mayGenerate(original, step.action)) return false;
  if (step.action === 'matrix' && negative.test(goal ? facts.goals[goal - 1].source : original)) return false;
  if (step.action === 'mode' && !modeAllowed(original, step.target)) return false;
  if (step.action === 'tvm' || step.action === 'window') {
    const source = goal ? facts.goals[goal - 1].source : original;
    if (!/(?:改|调|填|设|写|输入|=|\b(?:set|enter|change|fill)\b)/i.test(source) ||
        negative.test(source.split(/[，,。；;！!\n]/).find(s => queryCatalog(s).some(c => c.id === step.action)) ?? source)) return false;
  }
  if (step.action === 'plot' && (splitPrint(original) || printScope(original) ||
      !supportsPlot(step.expression, [step.xMin, step.xMax, step.yMin, step.yMax]))) return false;
  if ((step.action === 'integral' || step.action === 'plot') && negative.test(original)) return false;
  return validateSlots(facts, step, goal ? delegated(facts, goal) : [], goal);
}

// 当前执行器一次传递一个实际输出。逐目标比对顺序和对象来源，探索或多余的动作不算完成。
export function coversGoals(facts: Understanding | undefined, steps: readonly Step[]) {
  if (!facts) return true;
  if (missingActions(facts.original, steps).length) return false;
  const actions = steps.filter(s => s.action !== 'explore');
  if (actions.length !== facts.goals.length) return false;
  return facts.goals.every((goal, i) => {
    const step = actions[i];
    if (!retrieve(goal).some(c => c.id === step.action) || missingActions(goal.source, [step]).length) return false;
    const fromPrevious = 'source' in step && step.source === 'previous';
    return fromPrevious ? goal.dependsOn.length === 1 && goal.dependsOn[0] === i
      : goal.dependsOn.length === 0;
  });
}

// 第二阶段按候选生成模型 Schema。整份计划先验参再发键，避免错误的后续步骤留下半成品。
export function planSchema(original: string, facts?: Understanding) {
  if (facts && facts.original !== original) throw new Error('任务理解与本轮原文不符');
  const evidence = facts ?? { route: 'calculator', original, goals: [], entities: [], constraints: [] };
  const hits = facts ? facts.goals.flatMap(retrieve) : queryCatalog(original);
  const candidates = catalog.filter(c => hits.includes(c));
  const choices = candidates.map(candidate => definitions[candidate.id]);
  const schema = z.strictObject({
    steps: z.array(z.union([...choices, definitions.explore])).min(1).max(8),
  });
  function parse(args: unknown, completed: Step[] = []): Step[] {
    let prior = completed.at(-1);
    const { steps } = schema.parse(args);
    if (steps.length + completed.length > 1 && steps.some(s =>
      candidates.some(c => c.id === s.action && 'standalone' in c))) {
      throw new Error('计划中有只能单独执行的步骤，不能确认所有目标。');
    }
    if (facts && steps.some(s => s.action === 'explore') && steps.length > 1) throw new Error('目标或依赖未核实，探索不能夹带写入');
    if (steps.some(s => s.action !== 'explore') && !coversGoals(facts, [...completed, ...steps])) {
      throw new Error('计划未逐项覆盖原题目标或依赖关系，不能执行部分操作。请先补全计划或澄清。');
    }
    const seen = new Set<string>();
    for (const step of steps) {
      if (!checkSource(evidence, step, facts ? completed.length + seen.size + 1 : undefined)) {
        throw new Error(`${step.action} 缺少明确参数或与原题不符，请澄清，不可从手册示例补值`);
      }
      if (seen.has(step.action)) throw new Error('不重复执行同一个步骤');
      if (prior?.action === 'explore') throw new Error('探索后须先根据现场重新规划');
      if ('source' in step) {
        const previous = prior && ['matrix', 'RANM', 'TRN', 'lim', 'integral', 'RANK', 'DET'].includes(prior.action);
        if ((step.source === 'previous') !== !!previous) throw new Error('步骤引用不指向当前栈顶');
        if (step.action !== 'PR1' && previous && !['RANM', 'matrix', 'TRN'].includes(prior!.action)) {
          throw new Error('上一步没有输出矩阵');
        }
      }
      seen.add(step.action);
      prior = step;
    }
    return steps;
  }
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  return { candidates, schema, inputSchema, parse };
}
