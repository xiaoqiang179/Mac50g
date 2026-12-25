import { z } from 'zod';
import type { Capability } from './catalog.js';
import { goalRanges, slotRoles } from './grounding.js';
import { retrieve, type Question, type Understanding } from './intent.js';

export const binding = z.strictObject({
  entity: z.int().min(1).max(48).describe('第一阶段原文实体编号，从 1 开始'),
  goal: z.int().min(1).max(8), role: z.string().trim().min(1).max(80),
});

// 一个完整字面量可以按组名提交，也可以逐字段提交。只折叠同一候选声明过的整组，
// 不拆分原文、不复制数值。具体参数仍由原有的字面量和位置校验逐项核对。
function bindingRole(options: Capability[], fields: Set<string>, current: string) {
  if (fields.size === 1) return [...fields][0];
  const matches = options.map(option => Object.entries(option.groups ?? {})
    .filter(([, members]) => members.length === fields.size && members.every(key => fields.has(key)))
    .map(([name]) => name)).filter(names => names.length);
  if (matches.length !== 1) return;
  const [aliases] = matches;
  return aliases.includes(current) ? current : aliases[0];
}

// 首轮给出的是开放角色。只有找到参数定义后，模型才能把它绑定到具体字段。
// 绑定只能引用已有证据，不能改动原文、位置、已知角色或其他目标的输入。
export function bindEntities(facts: Understanding, bindings: z.infer<typeof binding>[]) {
  const result = structuredClone(facts);
  const byEntity = new Map<number, { goal: number; fields: Set<string> }>();
  const ranges = goalRanges(facts.turns?.[0] ?? facts.original, facts.goals);
  if (!ranges) return;
  for (const { entity, goal, role } of bindings) {
    const group = byEntity.get(entity) ?? { goal, fields: new Set<string>() };
    if (group.goal !== goal || group.fields.has(role)) return;
    group.fields.add(role);
    byEntity.set(entity, group);
  }
  for (const [entity, { goal, fields }] of byEntity) {
    const quote = result.entities[entity - 1];
    const target = facts.goals[goal - 1];
    if (!quote || !target || quote.goal && quote.goal !== goal) return;
    const options = retrieve(target);
    const role = bindingRole(options, fields, quote.role);
    if (!role || !options.some(c => slotRoles(c.id, role).length) ||
        (quote.role !== role && options.some(c => slotRoles(c.id, quote.role).length))) return;
    const { start, end } = ranges[goal - 1];
    if (!quote.goal && (quote.start < start || quote.start + quote.source.length > end)) return;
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
