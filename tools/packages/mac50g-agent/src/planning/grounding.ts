import { canonicalExpression, parseLimit } from '../limit-expression.js';
import { catalog, queryCatalog, type Action, type Capability, type SlotType } from './catalog.js';
import type { Understanding } from './intent.js';
import type { Step } from './request.js';
import { literal, readShape, squareContext, uniqueLiteral, type Entity } from './slot-literals.js';

export { locate } from './slot-literals.js';

type Values = Record<string, string>;
const rule = (action: Action): Capability => catalog.find(c => c.id === action)!;

export function slotTypes(action: Action): Record<string, SlotType> {
  return Object.fromEntries(Object.entries(rule(action).slots ?? {}).map(([k, v]) => [k, v.type]));
}

export function slotLabels(action: Action): Values {
  return Object.fromEntries(Object.entries(rule(action).slots ?? {}).map(([k, v]) => [k, v.label]));
}

export function slotRoles(action: Action, role: string): string[] {
  const { slots, groups } = rule(action);
  if (groups && Object.hasOwn(groups, role)) return [...groups[role]];
  return slots && Object.hasOwn(slots, role) ? [role] : [];
}

// 数学输入之外的标识符可以含数字或连字符。除此以外，不能悄悄忽略多出的数值、运算或函数。
function remainder(original: string, spans: Entity[]) {
  let cursor = 0;
  let rest = '';
  for (const { start, source } of spans.sort((a, b) => a.start - b.start)) {
    if (!source || !Number.isSafeInteger(start) || start < cursor ||
        original.slice(start, start + source.length) !== source) return;
    rest += original.slice(cursor, start) + ' ';
    cursor = start + source.length;
  }
  return (rest + original.slice(cursor)).replace(/\b(?:HP\s*)?50g\b|\bPR1\b|\bH-View\b|->/gi, ' ');
}

function consistentLabel(text: string, entity: Entity, rule: Capability, context: string) {
  const prefix = text.slice(0, entity.start).replace(/[\s:：=是为]+$/, '').toLowerCase();
  for (const [role, slot] of Object.entries(rule.slots!)) {
    const labels = [slot.label, ...slot.aliases];
    if (role !== entity.role && [role, ...labels].some(s => prefix.endsWith(s.toLowerCase()))) return false;
    // 单个表单数值还须有对应字段名，避免将其他字段的数字交给它。
    if (slot.named) {
      const compact = context.replace(/[ \t]+/g, '').toLowerCase();
      if (!labels.some(s => /^[a-z]+$/i.test(s) ? new RegExp('(?<![a-z_])' + s + '(?![a-z_])', 'i').test(context)
        : compact.includes(s.toLowerCase()))) return false;
    }
  }
  return true;
}

// 动词可能先于它的输入。用原文位置核对覆盖和归属，执行顺序另由步骤依赖约束。
export function goalRanges(first: string, goals: Understanding['goals']) {
  const segments: { start: number; end: number }[] = [];
  for (const { source } of goals) {
    if (!source) return;
    let start = first.indexOf(source);
    while (start >= 0 && segments.some(s => start < s.end && start + source.length > s.start)) {
      start = first.indexOf(source, start + 1);
    }
    if (start < 0) return;
    segments.push({ start, end: start + source.length });
  }
  let cursor = 0;
  for (const { start, end } of [...segments].sort((a, b) => a.start - b.start)) {
    if (/[^\s，,。；;！!]/.test(first.slice(cursor, start))) return;
    cursor = end;
  }
  if (!/[^\s，,。；;！!]/.test(first.slice(cursor))) return segments;
}

// 只扣除其他目标可核实的参数，保留全文绝对位置。不能整段删去后续目标，否则会漏掉后置尺寸或冲突数值。
function forGoal(facts: Understanding, action: Action, goal?: number) {
  const { original, entities, goals } = facts;
  const first = facts.turns?.[0] ?? original;
  if (goal === undefined) return { original, entities, context: first };
  const segments = goalRanges(first, goals);
  if (!segments || !goals[goal - 1]) return;
  const owner = (e: Entity) => e.goal ?? segments.findIndex(s =>
    e.start >= s.start && e.start + e.source.length <= s.end) + 1;
  const mine: Entity[] = [];
  const others: Entity[] = [];
  const { groups } = rule(action);
  for (const e of entities) {
    const n = owner(e);
    // 复合请求可能最后才说明整题矩阵尺寸。显式绑定的目标编号优先于它所在的分句。
    if (n === goal || (!e.goal && groups && slotRoles(action, e.role).length)) {
      mine.push(e);
      continue;
    }
    const source = goals[n - 1]?.source;
    if (!source) continue;
    const valid = queryCatalog(source).some(c => {
      const roles = slotRoles(c.id, e.role);
      if (!roles.length || !consistentLabel(original, e, c, source)) return false;
      if (roles.length > 1) return !!readShape(facts, e, source);
      return literal(slotTypes(c.id)[e.role], original, e) !== undefined;
    });
    if (valid) others.push(e);
  }
  if (remainder(original, others) === undefined) return;
  let scoped = original;
  for (const { start, source } of others) {
    scoped = scoped.slice(0, start) + ' '.repeat(source.length) + scoped.slice(start + source.length);
  }
  return { original: scoped, entities: mine, context: goals[goal - 1].source };
}

function readSlots(facts: Understanding, action: Action, goal?: number): Values | undefined {
  const capability = rule(action);
  const scope = forGoal(facts, action, goal);
  const { slots, groups } = capability;
  if (!slots || !scope) return;
  const { original, context } = scope;
  let entities = scope.entities.filter(e => slotRoles(action, e.role).length);
  // 兼容只有原始请求的单轮提案。已有实体时不得改走无实体路径，跨轮也不拼接猜值。
  if (!facts.entities.length && !capability.fields && !original.includes('\n')) {
    if ('variable' in slots) {
      const request = parseLimit(context);
      return request && { ...request };
    }
    const [role, field] = Object.entries(slots)[0];
    const unique = uniqueLiteral(original, groups ? Object.keys(groups)[0] : role, field.type);
    if (unique) entities = [unique];
  }

  const rest = remainder(original, entities);
  if (rest === undefined) return;
  const values: Values = {};
  for (const e of entities) {
    const roles = slotRoles(action, e.role);
    if (roles.some(role => Object.hasOwn(values, role)) || !consistentLabel(original, e, capability, context)) return;
    if (roles.length > 1) {
      const shape = readShape(facts, e, context);
      if (!shape) return;
      Object.assign(values, shape);
    } else {
      const value = literal(slots[e.role].type, facts.original, e);
      if (value === undefined) return;
      values[e.role] = value;
    }
  }

  let unused = rest;
  if (groups && entities.length === 2) {
    if (squareContext(context) && values.rows !== values.cols) return;
    const pair = uniqueLiteral(original, 'shape', 'dimension');
    if (pair) {
      const dims = readShape(facts, pair, context);
      if (!dims || dims.rows !== values.rows || dims.cols !== values.cols ||
          entities.find(e => e.role === 'rows')?.start !== pair.start) return;
      unused = remainder(original, [pair])!;
    }
  }
  if (/[\d²³^+×*÷/−-]/.test(unused)) return;
  if ('expression' in slots && /(?:sin|cos|tan|exp|ln|log|sqrt|abs)\s*\(|π|∞|\bpi\b/i.test(unused)) return;
  if (capability.defaults && /[负零〇一二三四五六七八九十百千万亿]\s*(?:到|至|~|～|,|，)\s*[负零〇一二三四五六七八九十百千万亿]/.test(unused)) return;
  if ('variable' in slots) {
    const { expression, variable, point } = values;
    if (!expression || expression.includes('=') || /[左右]极限|单侧|从[左右]|one.sided/i.test(original) ||
        expression.match(/\b[A-Z]\b/g)?.some(name => name !== variable)) return;
    const parsed = parseLimit(context);
    if (parsed && (parsed.expression !== expression || parsed.variable !== variable || parsed.point !== point)) return;
  }
  return values;
}

function allowedDefaults(capability: Capability, values: Values, delegated: readonly string[]): Values {
  const match = capability.defaults?.find(d => Object.entries(d.when).every(([k, v]) => values[k] === v));
  if (!match || Object.entries(match.values).some(([k, v]) => Object.hasOwn(values, k) && values[k] !== v)) return {};
  return Object.fromEntries(Object.entries(match.values).filter(([k]) => delegated.includes(k) && !Object.hasOwn(values, k)));
}

export function verifiedDefaults(facts: Understanding, action: Action, delegated: readonly string[], goal?: number): Values {
  const capability = rule(action);
  if (!delegated.length || !capability.defaults) return {};
  const values = readSlots(facts, action, goal);
  return values ? allowedDefaults(capability, values, delegated) : {};
}

// 模型分别给出原文角色和技能参数。本机逐槽比对，既不从检索词取值，也不把模型的授权声明当成原文。
export function grounded(facts: Understanding | undefined, action: Action, slots: Values,
  delegated: readonly string[] = [], goal?: number) {
  if (!facts) return false;
  const capability = rule(action);
  const values = readSlots(facts, action, goal);
  if (!values) return false;
  const expected = { ...allowedDefaults(capability, values, delegated), ...values };
  const types = slotTypes(action);
  return Object.keys(types).length === Object.keys(slots).length && Object.entries(types).every(([role, type]) => {
    if (!Object.hasOwn(slots, role) || !Object.hasOwn(expected, role)) return false;
    const proposed = type === 'expression' ? canonicalExpression(slots[role]) : slots[role].replaceAll('−', '-');
    return proposed === expected[role];
  });
}

export function validateSlots(facts: Understanding, step: Step, delegated: readonly string[] = [], goal?: number): boolean {
  // 对象引用和探索查询由调用方按实际输出、原文授权另行核对。
  if ('source' in step || step.action === 'explore') return true;
  const { action, ...slots } = step;
  return grounded(facts, action, Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, String(v)])), delegated, goal);
}
