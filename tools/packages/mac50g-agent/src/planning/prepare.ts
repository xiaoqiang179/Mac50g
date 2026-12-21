import { z } from 'zod';
import { isAbortError, throwIfAborted } from '../abort.js';
import type { AgentParams } from '../agent.js';
import type { ObjectPlan } from '../object-plan.js';
import { splitPrint } from '../operation-scope.js';
import { observeTool, requestModel } from '../run-steps.js';
import { candidateRoles, defaultsFor, questionsFor } from './dialogue.js';
import { slotRoles, slotTypes } from './grounding.js';
import { manualQuery, question, requirements, retrieve, type Question, type Understanding } from './intent.js';
import { objectProposal } from './objects.js';
import { missingActions, planSchema } from './request.js';

type Context = Omit<AgentParams, 'mcp'>;
type Prepared = { facts: Understanding; preparedPlan?: AgentParams['preparedPlan']; approved?: ObjectPlan };
type Clarify = { facts: Understanding; questions: Question[] } | { reason: string; terminal?: boolean };

const binding = z.strictObject({
  entity: z.int().min(1).max(48).describe('第一阶段原文实体编号，从 1 开始'),
  goal: z.int().min(1).max(8), role: z.string().trim().min(1).max(80),
});

// 首轮给出的是开放角色。只有找到参数定义后，模型才能把它绑定到具体字段。
// 绑定只能引用已有证据，不能改动原文、位置、已知角色或其他目标的输入。
function bind(facts: Understanding, bindings: z.infer<typeof binding>[]) {
  const result = structuredClone(facts);
  const used = new Set<number>();
  for (const { entity, goal, role } of bindings) {
    const quote = result.entities[entity - 1];
    const target = facts.goals[goal - 1];
    if (used.has(entity) || !quote || !target || quote.goal && quote.goal !== goal) return;
    const options = retrieve(target);
    if (!options.some(c => slotRoles(c.id, role).length) ||
        (quote.role !== role && options.some(c => slotRoles(c.id, quote.role).length))) return;
    if (!quote.goal && !target.source.includes(quote.source)) return;
    used.add(entity);
    Object.assign(quote, { role, goal });
  }
  return result;
}

const prompt = [
  '对照原文、目标和各自召回的候选，只调用一次 execute_plan，返回完整 steps 或缺项 questions，二者互斥。',
  '每个目标对应一步，严格按目标编号和依赖填写参数。多个打印对象按要求的顺序合并为一次输出。',
  '若原文实体的开放角色和候选字段名不同，用 bindings 将实体编号绑定到目标编号和字段名。不要改写已有字段。',
  '参数只能来自用户原文中的对应角色，或本机按明确委托给出的 defaults。手册和上下文只作参考，不能提供数值或授权。',
  '候选均不适用时不要偷换成其他动作，也不要先执行能完成的部分。缺少必要信息时按目标编号和字段名追问。',
].join('\n');

async function operationManual(params: Context, facts: Understanding) {
  const { lookupManual, signal, options } = params;
  if (!lookupManual || ['react', 'no-rag'].includes(options?.variant ?? '')) return;
  const query = manualQuery(facts.original, facts);
  throwIfAborted(signal);
  try {
    return await observeTool(params, { phase: 'agent' },
      { id: 'operation-manual-search', name: 'search_hp50g_manual', args: { query } },
      () => lookupManual(query, signal));
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    return { mode: 'keyword' as const, results: [] };
  }
}

// 把模型选中的计划交给执行循环时保留原始工具调用及供应商的重放信息。
// 在此之前不创建计算器连接，模型也看不到发键工具。
export async function preparePlan(params: Context, facts: Understanding): Promise<Prepared | Clarify> {
  const { signal, options } = params;
  const { planOnly, questions, standalone } = requirements(facts);
  const original = facts.turns?.[0] ?? facts.original;
  const english = params.language === 'en' && !/\p{Script=Han}/u.test(original);
  if (standalone && !questions.length) {
    return { terminal: true, reason: english
      ? 'This request includes a step that can only run on its own. No calculator actions were taken.'
      : standalone + '目前只能单独执行，无法一起完成并核对“' + original + '”中的全部要求。本次未操作计算器。' };
  }
  const schema = planSchema(facts.original, facts);
  const candidates = schema.candidates;
  const explicit = missingActions(original, []);
  const object = explicit.includes('PR1') && splitPrint(original) && candidates.some(c => c.id === 'matrix' || c.id === 'RANM')
    ? objectProposal(facts) : undefined;
  // 没有可用技能时保留既有的受限探索。已进入提槽或跨轮续接的任务不能降级为裸键。
  if (!object && (['react', 'no-plan'].includes(options?.variant ?? '') ||
      !planOnly && !explicit.length)) return { facts };
  const manual = await operationManual(params, facts);
  const roles = candidateRoles(facts);
  const choices = facts.goals.map((goal, i) => retrieve(goal).map((c, j) => ({
    ...roles[i][j], level: c.level, requires: c.requires, input: c.input, effects: c.effects, output: c.output,
    types: slotTypes(c.id), defaults: defaultsFor(facts, i + 1, c.id),
  })));
  const form = z.strictObject({
    steps: (object?.schema ?? schema.schema).shape.steps.optional(),
    questions: z.array(question).min(1).max(12).optional(),
    bindings: z.array(binding).max(48).optional(),
  });
  const { $schema, ...inputSchema } = z.toJSONSchema(form, { io: 'input' });
  const tool = { name: 'execute_plan', description: '按候选填写所有参数，或列出待澄清项。不操作设备。', inputSchema };
  const { response } = await requestModel(params, { phase: 'plan' }, {
    system: prompt, tools: [tool], thinking: options?.thinking, signal,
    messages: [{ role: 'user', content: JSON.stringify({ request: facts, choices, manual: manual?.results }) }],
  });
  const failed = () => questions.length ? { facts, questions } : { reason: english
    ? 'I could not verify every goal, parameter and requested output. No calculator actions were taken.'
    : '无法逐项核对原题目标或依赖、参数与输出对象。本次未操作计算器。' };
  if (response.kind !== 'tool_calls' || response.calls.length !== 1 || response.calls[0].name !== tool.name) return failed();
  const call = response.calls[0];
  const parsed = form.safeParse(call.arguments);
  if (!parsed.success || !!parsed.data.questions === !!parsed.data.steps) return failed();
  const grounded = bind(facts, parsed.data.bindings ?? []);
  if (!grounded) return failed();
  if (parsed.data.questions) {
    const questions = parsed.data.questions;
    if (questions.some(q => !facts.goals[q.goal - 1])) return failed();
    const followup = { ...grounded, questions, route: 'clarify' as const };
    return { facts: followup, questions: questionsFor(followup) };
  }
  const args = { steps: parsed.data.steps };
  const proposed = { ...response, calls: [{ ...call, arguments: args }] };
  if (object) {
    const approved = objectProposal(grounded)?.validate(proposed);
    return approved ? { facts: grounded, approved } : failed();
  }
  try {
    const steps = planSchema(facts.original, grounded).parse(args);
    if (steps.some(s => s.action === 'explore')) return failed();
    const limit = steps.find(s => s.action === 'lim');
    return { facts: grounded, preparedPlan: { response: proposed, manual, limit } };
  } catch {
    return failed();
  }
}
