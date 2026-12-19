import { z } from 'zod';
import { canonicalExpression, parseLimit } from '../limit-expression.js';
import { requestedCurve } from './plot.js';
import { queryCatalog, type Action } from './catalog.js';

// 第一阶段只保留文本证据，不把复合目标压缩成单一意图标签。
export function understand(original: string) {
  const clauses = original.split(/[，。；！\n]/).map(s => s.trim()).filter(Boolean);
  const constraints = clauses.filter(s => /不|别|只|禁止|保留|精确|近似|without|don't|only|keep/i.test(s));
  const entities = [...original.matchAll(/\[\[[^\n]+?\]\]|\d+\s*[×x*]\s*\d+|[−+-]?\d+(?:\.\d+)?|[a-z]+|栈顶|上一步/gi)]
    .map(match => ({ text: match[0], start: match.index! }));
  const goals = clauses.filter(s => !/^(?:请)?(?:不|别|禁止|勿|don't|do not)/i.test(s));
  const terms = [...new Set([...goals, ...entities.map(e => e.text)])];
  return { original, goals, entities, constraints, terms };
}

const source = z.enum(['stack', 'previous']).describe('stack 须原文明确引用栈顶，previous 为上一步实际输出');
const size = z.int().min(1).max(10);
const numeric = z.string().regex(/^[+−-]?\d+(?:\.\d+)?$/).max(100);
const definitions = {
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
  plot: z.strictObject({ action: z.literal('plot'), expression: z.enum(['X^2', 'SIN(X)']) }),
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
      if (c.id === 'RANM') return /生成|创建|\b(?:generate|create|RANM)\b/i.test(positive);
      // 检索允许子串，验收则要求完整的命令或操作词，避免把 determine 认作 DET。
      return c.level === 'L2' && c.keywords.some(term =>
        /^[a-z]/i.test(term) ? words.has(term.toLowerCase()) : positive.includes(term));
    })
    .filter(c => !done.has(c.id))
    .map(c => c.id);
}

function one(text: string, pattern: RegExp) {
  const matches = [...text.matchAll(pattern)];
  return matches.length === 1 ? matches[0] : undefined;
}

export function matrixRows(value: string): string[][] {
  const normalized = value.replaceAll('−', '-');
  if (!normalized.startsWith('[[') || !normalized.endsWith(']]')) throw new Error('需要完整的整数矩阵');
  const rows = normalized.slice(2, -2).split(/\]\s*,?\s*\[/).map(row => {
    const values = row.trim().split(/\s*,\s*|\s+/);
    if (!values.every(v => /^-?\d+$/.test(v))) throw new Error('需要完整的整数矩阵');
    return values;
  });
  if (rows.some(row => row.length !== rows[0].length)) throw new Error('矩阵各行长度不一致');
  return rows;
}

function checkSource(text: string, step: Step) {
  switch (step.action) {
    case 'mode': {
      const target = one(text, /(?:切换?|改|设置?|调|switch|set)\s*(?:到|为|成|至|to)?\s*(RPN|ALG|逆波兰|代数模式)/gi)?.[1];
      return target && step.target === (/RPN|逆波兰/i.test(target) ? 'RPN' : 'ALG');
    }
    case 'matrix':
      return step.value === one(text, /\[\[[^\n]+?\]\]/g)?.[0] && matrixRows(step.value).length > 0;
    case 'RANM': {
      const dims = one(text, /(?<![\d.−-])(\d+)\s*[×x*]\s*(\d+)(?![.\d])/gi);
      return /随机.*矩阵|RANM|random matrix/i.test(text) && dims &&
        Number(dims[1]) === step.rows && Number(dims[2]) === step.cols;
    }
    case 'lim': {
      const original = parseLimit(text);
      return original && original.expression === canonicalExpression(step.expression) &&
        original.variable === step.variable && original.point === step.point;
    }
    case 'integral': {
      const bounds = one(text, /X(?:²|\^2)\s*从\s*(\d+)\s*到\s*(\d+)\s*的?定积分/gi);
      return bounds && bounds[1] === step.lower && bounds[2] === step.upper;
    }
    case 'tvm':
      return one(text, /(?:现值|\bPV)\s*(?:改|设|填|输入|=)\s*[成为至]?\s*([+−-]?\d+(?:\.\d+)?)(?![.\d,万亿])/gi)?.[1] === step.value;
    case 'plot':
      return requestedCurve(text) === step.expression;
    case 'window':
      return one(text, /(?:横轴|水平|H-View)\s*(?:右端点?|上限|最大值)\s*(?:改|设|=)[成为至]?\s*([+−-]?\d+(?:\.\d+)?)(?![.\d])/gi)?.[1] === step.value;
    case 'explore':
      return text.includes(step.query);
    case 'PR1':
      if (/(?:不|别|勿|禁止|don't|without)\s*(?:要|用)?\s*(?:打印|print)/i.test(text)) return false;
      return step.source === 'previous' || /栈顶|这个结果|stack top/i.test(text);
    default:
      return step.source === 'previous' || /栈顶|stack top/i.test(text);
  }
}

// 第二阶段按候选生成模型 Schema。整份计划先验参再发键，避免错误的后续步骤留下半成品。
export function planSchema(original: string) {
  const facts = understand(original);
  const candidates = queryCatalog(facts.goals.join('\n')).filter(c => c.id !== 'plot' || requestedCurve(original));
  const choices = candidates.map(candidate => definitions[candidate.id]);
  const schema = z.strictObject({
    steps: z.array(z.union([...choices, definitions.explore])).min(1).max(8),
  });
  function parse(args: unknown, prior?: Step): Step[] {
    const { steps } = schema.parse(args);
    if (steps.some(s => s.action === 'plot') && steps.length !== 1) throw new Error('绘图只能单独执行');
    const seen = new Set<string>();
    for (const step of steps) {
      if (!checkSource(original, step)) {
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
  return { facts, candidates, inputSchema, parse };
}
