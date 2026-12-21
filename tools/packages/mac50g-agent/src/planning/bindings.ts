import { z } from 'zod';
import { goalRanges, slotRoles } from './grounding.js';
import { retrieve, type Question, type Understanding } from './intent.js';

export const binding = z.strictObject({
  entity: z.int().min(1).max(48).describe('第一阶段原文实体编号，从 1 开始'),
  goal: z.int().min(1).max(8), role: z.string().trim().min(1).max(80),
});

// 首轮给出的是开放角色。只有找到参数定义后，模型才能把它绑定到具体字段。
// 绑定只能引用已有证据，不能改动原文、位置、已知角色或其他目标的输入。
export function bindEntities(facts: Understanding, bindings: z.infer<typeof binding>[]) {
  const result = structuredClone(facts);
  const used = new Set<number>();
  const ranges = goalRanges(facts.turns?.[0] ?? facts.original, facts.goals);
  if (!ranges) return;
  for (const { entity, goal, role } of bindings) {
    const quote = result.entities[entity - 1];
    const target = facts.goals[goal - 1];
    if (used.has(entity) || !quote || !target || quote.goal && quote.goal !== goal) return;
    const options = retrieve(target);
    if (!options.some(c => slotRoles(c.id, role).length) ||
        (quote.role !== role && options.some(c => slotRoles(c.id, quote.role).length))) return;
    const { start, end } = ranges[goal - 1];
    if (!quote.goal && (quote.start < start || quote.start + quote.source.length > end)) return;
    used.add(entity);
    Object.assign(quote, { role, goal });
  }
  return result;
}

export const questionBinding = z.strictObject({
  goal: z.int().min(1).max(8),
  role: z.string().trim().min(1).max(80).describe('已有问题中尚未映射的角色原名'),
  fields: z.array(z.string().trim().min(1).max(80)).min(1).max(12).describe('同一候选下对应的字段名'),
});

// 首轮不提供完整候选定义，问题中也可能使用开放角色。映射只能细化已有问题。
export function bindQuestions(facts: Understanding, questions: Question[], bindings: z.infer<typeof questionBinding>[]) {
  const result = structuredClone(questions);
  for (const { goal, role, fields } of bindings) {
    const target = facts.goals[goal - 1];
    const open = result.filter(q => q.goal === goal && q.roles.includes(role));
    if (!target || !open.length || new Set(fields).size !== fields.length) return;
    const options = retrieve(target);
    if (options.some(c => slotRoles(c.id, role).length) ||
        !options.some(c => fields.every(field => slotRoles(c.id, field).length === 1))) return;
    const reserved = result.filter(q => q.goal === goal).flatMap(q => q.roles);
    if (fields.some(field => reserved.includes(field))) return;
    for (const q of open) q.roles = q.roles.flatMap(r => r === role ? fields : [r]);
  }
  return result;
}
