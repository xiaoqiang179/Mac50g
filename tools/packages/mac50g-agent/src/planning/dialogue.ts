import { z } from 'zod';
import { binding, bindEntities, bindQuestions, questionBinding } from './bindings.js';
import type { LLMResponse, MCPToolInfo } from '../providers/provider.js';
import { needsSeparateAuthorization, negative, printing, readOnly } from '../operation-scope.js';
import { openPrintTarget } from '../object-plan.js';
import { locate, slotLabels, slotRoles, verifiedDefaults } from './grounding.js';
import { delegation, retrieve, type Question, type Understanding } from './intent.js';
import type { Action, Capability } from './catalog.js';

export interface PendingRequest {
  facts: Understanding;
  questions: Question[];
}

// 续接只能填本机保存的缺项。模型无权在这里重写目标、改掉旧约束，或把历史消息当作本轮授权。
const followup = z.strictObject({
  action: z.enum(['new', 'cancel', 'continue']),
  bindings: z.array(binding).max(48).optional(),
  questionBindings: z.array(questionBinding).max(12).optional(),
  answers: z.array(z.strictObject({
    goal: z.int().min(1).max(8),
    role: z.string().trim().min(1).max(80),
    source: z.string().trim().min(1).max(8192).describe('仅从最新用户回复原样摘录的值'),
    occurrence: z.int().min(1).optional(),
  })).max(32).optional(),
  delegations: z.array(delegation).max(8).optional(),
  constraints: z.array(z.string().trim().min(1).max(8192)).max(16).optional(),
});
const { $schema, ...inputSchema } = z.toJSONSchema(followup, { io: 'input' });
export const resolveTool: MCPToolInfo = {
  name: 'resolve_request', description: '判断最新回复与待澄清任务的关系，不操作设备。', inputSchema,
};

export const resolvePrompt = [
  '仅调用一次 resolve_request。只根据最新的用户回复作判断。待澄清任务仅供理解指代，绝不可复制旧值。',
  '取消选 cancel。新任务、替换已知值、改变动作或新增副作用选 new，交给新任务独立核对。',
  '询问用法或希望自己跟练时选 new，不把其中的数值当成补参。确认操作意图也需按新请求核对。',
  '补充先前缺项选 continue，只填原目标编号和待补角色。可用 groups 中的组合角色摘录一个完整值。',
  '补齐已追问的输出对象、次序或去向仍属原目标。逐项摘录用户明确给出的信息，勿沿用提问中的假设。',
  '已知实体是开放角色时用 bindings 按编号绑定候选字段。问题中的开放角色用 questionBindings 指明其对应字段，再按字段名作答。只引用编号，禁止重写旧值。',
  '回答中有改变先前要求的内容时不要只截取数值。不能确定时返回 continue 和空 answers。',
  '若用户明确交由助手选择，用 delegations 引用授权原话及明确委托的待补角色。不可猜测值，不代替用户同意副作用。',
  '约束 constraints 必须是最新回复的逐字片段。不要复制系统提示。没有依据的字段留空。',
].join('\n');

export function delegated(facts: Understanding, goal: number) {
  return [...new Set(facts.delegations?.filter(d => d.goal === goal).flatMap(d => d.roles))];
}

export function defaultsFor(facts: Understanding, goal: number, action: Action) {
  return verifiedDefaults(facts, action, delegated(facts, goal), goal);
}

export function candidateRoles(facts: Understanding) {
  return facts.goals.map(goal => retrieve(goal).map((c: Capability & { id: Action }) => ({
    action: c.id, fields: slotLabels(c.id), groups: c.groups,
    delegable: [...new Set(c.defaults?.flatMap(d => Object.keys(d.values)))],
  })));
}

function rolesFor(facts: Understanding, goal: number, role: string) {
  const entries = retrieve(facts.goals[goal - 1]).flatMap(c => slotRoles(c.id, role));
  return entries.length ? [...new Set(entries)] : [role];
}

export function questionsFor(facts: Understanding): Question[] {
  if (facts.questions?.length) return facts.questions.map(q => ({
    ...q, roles: [...new Set(q.roles.flatMap(r => rolesFor(facts, q.goal, r)))],
  }));
  // 旧提案将问题写在目标里。保留每个目标，不只展示第一句。
  return facts.goals.map((goal, index) => ({
    goal: index + 1, question: goal.goal,
    roles: [...new Set(retrieve(goal).flatMap(c => Object.keys(slotLabels(c.id))))]
      .filter(role => !facts.entities.some(e => e.role === role && (!e.goal || e.goal === index + 1))),
  }));
}

export function ask(questions: Question[]) {
  return [...new Set(questions.map(q => q.question))].join('\n\n');
}

type Resolution = { action: 'new' | 'cancel' } | { action: 'continue'; pending: PendingRequest };

export function resolveReply(
  pending: PendingRequest, original: string, response: LLMResponse,
): Resolution | undefined {
  if (response.kind !== 'tool_calls' || response.calls.length !== 1 || response.calls[0].name !== resolveTool.name) return;
  const result = followup.safeParse(response.calls[0].arguments);
  if (!result.success) return;
  const { action, answers = [], constraints = [], delegations = [] } = result.data;
  if (action !== 'continue') return { action };
  if (pending.facts.route === 'manual' || pending.facts.route === 'tutor') return;
  const facts = bindEntities(pending.facts, result.data.bindings ?? []);
  if (!facts) return;
  const unresolved = bindQuestions(facts, pending.questions, result.data.questionBindings ?? []);
  if (!unresolved) return;
  const turns = facts.turns ?? [facts.original];
  if (turns.length >= 8 || facts.original.length + original.length > 16384 ||
      constraints.some(s => !original.includes(s)) || (!answers.length && !delegations.length)) return;
  if (negative.test(original) || needsSeparateAuthorization(original) || readOnly.test(original)) return;
  // 仅可补充正在询问且原文没有宾语的打印动作。模型选择目标后仍须用本轮全文核对次序和份数。
  if (printing.test(original)) {
    const goal = facts.goals.length;
    // 只有尚未受限的输出可以一次补全。旧限制或早先已填的输出字段不能被最新一句覆盖。
    const priorOutput = facts.entities.some(e => e.goal === goal && e.start >= turns[0].length);
    if (facts.constraints.length || priorOutput) return;
    if (facts.outputTurn !== undefined || !openPrintTarget(turns[0]) ||
        !printing.test(facts.goals[goal - 1].source) ||
        !answers.length || answers.some(a => a.goal !== goal) || delegations.length) return;
    facts.outputTurn = turns.length;
  }
  // 一个完整值可能跨越标点。按原文位置核对每个分句，不能凭另一处同名片段通过。
  const quotes = [...answers, ...delegations].map(a => {
    const start = locate(original, a.source, 'occurrence' in a ? a.occurrence : undefined);
    return { start, end: start + a.source.length };
  });
  for (const part of original.matchAll(/[^，,。；;！!\n]+/g)) {
    if (part[0].trim() && !quotes.some(({ start, end }) => start >= 0 &&
        original.slice(Math.max(start, part.index), Math.min(end, part.index + part[0].length)).trim())) return;
  }
  const offset = facts.original.length + 1;
  const filled = new Map<number, Set<string>>();
  const fill = (goal: number, role: string) => {
    const open = unresolved.filter(q => q.goal === goal);
    if (!open.some(q => q.roles.length) || !facts.goals[goal - 1]) return false;
    const roles = open.flatMap(q => q.roles);
    const expanded = rolesFor(facts, goal, role);
    const used = filled.get(goal) ?? new Set<string>();
    if (expanded.some(r => used.has(r) || !roles.includes(r) || delegated(facts, goal).includes(r) ||
        facts.entities.some(e => (e.goal ? e.goal === goal : facts.goals[goal - 1].source.includes(e.source)) &&
          rolesFor(facts, goal, e.role).includes(r)))) return false;
    expanded.forEach(r => used.add(r));
    filled.set(goal, used);
    return true;
  };
  for (const a of answers) {
    const start = locate(original, a.source, a.occurrence);
    if (start < 0 || !fill(a.goal, a.role) || facts.entities.some(e =>
      e.start < offset + start + a.source.length && offset + start < e.start + e.source.length)) return;
    facts.entities.push({ ...a, start: offset + start });
  }
  facts.original += '\n' + original;
  facts.turns = [...turns, original];
  facts.constraints.push(...constraints);
  for (const d of delegations) {
    if (!original.includes(d.source) || !d.roles.every(r => fill(d.goal, r))) return;
    (facts.delegations ??= []).push(d);
    const allowed = retrieve(facts.goals[d.goal - 1]).some(c => {
      const defaults = defaultsFor(facts, d.goal, c.id);
      return d.roles.every(role => Object.hasOwn(defaults, role));
    });
    if (!allowed) return;
  }
  const questions = unresolved.flatMap(q => {
    const resolved = filled.get(q.goal);
    // 补全同一目标的参数不代表用户已委托操作，不能顺带消除意图问题。
    if (!resolved || !q.roles.length) return [q];
    const roles = q.roles.filter(role => !resolved.has(role));
    if (!roles.length) return [];
    if (roles.length === q.roles.length) return [q];
    const labels = Object.assign({}, ...retrieve(facts.goals[q.goal - 1]).map(c => slotLabels(c.id)));
    const question = /\p{Script=Han}/u.test(q.question)
      ? '请补充' + roles.map(r => labels[r] ?? r).join('、') + '。'
      : 'Please provide ' + roles.join(', ') + '.';
    return [{ ...q, roles, question }];
  });
  // 只接受同轮明确指定的完整输出，不把半份打印要求先存成授权，再用别轮的答复凑齐。
  if (facts.outputTurn !== undefined && questions.some(q => q.goal === facts.goals.length)) return;
  facts.route = questions.length ? 'clarify' : 'calculator';
  facts.questions = questions;
  return { action, pending: { facts, questions } };
}
