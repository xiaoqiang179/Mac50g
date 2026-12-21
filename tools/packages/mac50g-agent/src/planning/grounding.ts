import { catalog, type Action } from './catalog.js';
import { canonicalExpression } from '../limit-expression.js';
import type { Understanding } from './intent.js';

type Entity = Understanding['entities'][number];

const number = /^[+−-]?\d+(?:\.\d+)?$/;
const decimal = (value: string) => value.replaceAll('−', '-');

// 位置来自摘录，不能把负数的绝对值或较长数值的一部分当作独立参数。
export function locate(original: string, source: string, occurrence?: number, occupied: Entity[] = []) {
  let start = -1;
  let count = 0;
  const numeric = number.test(source);
  while ((start = original.indexOf(source, start + 1)) !== -1) {
    if (occurrence && ++count !== occurrence) continue;
    if (numeric && (/[\d.]/.test(original[start - 1] ?? '') ||
        /[\d.]/.test(original[start + source.length] ?? '') ||
        /(?:^|[^\d)])[-−+]$/.test(original.slice(0, start)))) continue;
    if (!occurrence && occupied.some(e => start >= e.start && start < e.start + e.source.length)) continue;
    return start;
  }
  return -1;
}

function expression(source: string) {
  return source === '正弦曲线' ? 'SIN(X)' : canonicalExpression(source);
}

// 模型分别给出原文角色和技能参数。本机按类型做等价比较，不从句式、示例、检索词或默认值猜槽值。
export function grounded(facts: Understanding | undefined, action: Action, slots: Record<string, string>) {
  const capability = catalog.find(c => c.id === action);
  if (!facts || !capability || !('fields' in capability)) return false;
  const spans: Entity[] = [];
  for (const [role, proposed] of Object.entries(slots)) {
    const matches = facts.entities.filter(e => e.role === role);
    if (matches.length !== 1) return false;
    const entity = matches[0];
    const { start, source } = entity;
    if (facts.original.slice(start, start + source.length) !== source) return false;
    // 显式标注的参数名与模型给出的角色冲突时，不能凭两次模型回答相同就通过。
    const prefix = facts.original.slice(0, start).replace(/[\s:：=]+$/, '').toLowerCase();
    for (const [key, label] of Object.entries(capability.fields)) {
      if (role !== key && (prefix.endsWith(label) || prefix.endsWith(key.toLowerCase()))) return false;
    }
    if (role === 'expression') {
      if (/[a-z_\d(]$/i.test(facts.original.slice(0, start)) ||
          /^[a-z_\d)]/i.test(facts.original.slice(start + source.length))) return false;
      const parsed = expression(source);
      if (!parsed || parsed !== canonicalExpression(proposed)) return false;
    } else if (!number.test(source) || decimal(source) !== decimal(proposed)) return false;
    spans.push(entity);
  }
  // 同一个字面值不能被反复引用来补缺参。保留未消费的数学符号，防止截取子式或忽略冲突值。
  let cursor = 0;
  let rest = '';
  for (const { start, source } of spans.sort((a, b) => a.start - b.start)) {
    if (start < cursor) return false;
    rest += facts.original.slice(cursor, start) + ' ';
    cursor = start + source.length;
  }
  rest += facts.original.slice(cursor);
  return !/[\d²³^+×*÷/−-]/.test(rest);
}
