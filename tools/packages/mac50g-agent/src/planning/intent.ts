import { locate } from './grounding.js';
import { z } from 'zod';
import type { LLMResponse, MCPToolInfo } from '../providers/provider.js';
import { catalog, queryCatalog } from './catalog.js';

const quote = z.string().trim().min(1).max(8192);
const term = z.string().trim().min(1).max(80);
const proposal = z.strictObject({
  route: z.enum(['manual', 'calculator', 'clarify']),
  goals: z.array(z.strictObject({
    source: quote.describe('按原文顺序连续摘录，所有目标合起来覆盖本轮全文，保留限定词'),
    goal: z.string().trim().min(1).max(512).describe('独立、可核对的目标。clarify 时写需要用户回答的问题'),
    terms: z.array(term).max(8).describe('用于检索的命令、技能标识、同义词或手册术语'),
    dependsOn: z.array(z.int().min(1).max(8)).max(7).describe('依赖的前序目标编号，从 1 开始'),
  })).min(1).max(8),
  entities: z.array(z.strictObject({
    role: term.describe('原文实体的语义角色，已知参数使用其字段名'),
    source: quote.describe('实体的原文片段，保留符号和单位，不在这里换算'),
    occurrence: z.int().min(1).optional().describe('同一片段多次出现时，给出在本轮原文中第几次出现'),
  })).max(48),
  constraints: z.array(quote).max(24).describe('用户限制条件的原文片段，包含否定、范围、保留和禁止事项'),
});
const { $schema, ...inputSchema } = z.toJSONSchema(proposal, { io: 'input' });
export const interpretationTool: MCPToolInfo = {
  name: 'interpret_request', description: '提出任务理解供本机核验。不会操作设备。', inputSchema,
};

export const interpretationPrompt = [
  '理解本轮 HP 50g 请求，只调用一次 interpret_request。历史仅供消解指代，不能成为本轮原文或授权。',
  '询问原理或用法选 manual。只有用户明确要求实际操作或观察设备才选 calculator。意图或必要信息含糊时选 clarify。',
  '按语义将每个要求的结果或动作分别列为开放目标，包括依赖上一步的后续动作。不要把输入参数、环境和禁止事项列作动作。',
  '原文摘录要完整覆盖本轮，不能漏掉后半句。提取实体及其角色，单独保留所有限制。不得增加用户未要求的操作或补造缺失值。',
  '按角色分别摘录完整表达式和每个带符号的数，不改写原文。矩阵尺寸和对象引用保留原文。未列出的角色可自行命名。',
  '检索词可参考本机技能和命令，也可使用目录以外的术语。此处不规划按键，不给答案。',
  ...catalog.map(c => `${c.id}：${c.input} → ${c.output}` +
    ('fields' in c ? '，必需实体角色 ' + JSON.stringify(c.fields) : '')),
].join('\n');

export type Goal = z.infer<typeof proposal>['goals'][number];
export type Understanding = Omit<z.infer<typeof proposal>, 'entities'> & {
  original: string;
  entities: Array<z.infer<typeof proposal>['entities'][number] & { start: number }>;
};

// 只校验模型交回的证据。未覆盖的文字、越界引用或来自历史的参数不能默默降级成另一条可执行请求。
export function readInterpretation(response: LLMResponse, original: string): Understanding | undefined {
  if (response.kind !== 'tool_calls' || response.calls.length !== 1) return;
  const [call] = response.calls;
  if (call.name !== interpretationTool.name) return;
  const result = proposal.safeParse(call.arguments);
  if (!result.success) return;
  const { goals, constraints, entities } = result.data;
  let cursor = 0;
  for (const [i, { source, dependsOn }] of goals.entries()) {
    if (new Set(dependsOn).size !== dependsOn.length || dependsOn.some(n => n > i)) return;
    const start = original.indexOf(source, cursor);
    if (start < 0 || /[^\s，,。；;！!]/.test(original.slice(cursor, start))) return;
    cursor = start + source.length;
  }
  if (original.slice(cursor).replace(/[\s，,。；;！!]/g, '') || constraints.some(s => !original.includes(s))) return;
  const expressions = entities.filter(e => e.role === 'expression')
    .map(e => ({ ...e, start: locate(original, e.source, e.occurrence) }));
  const anchored = entities.map(e => ({ ...e, start: locate(original, e.source, e.occurrence,
    e.role === 'expression' ? [] : expressions) }));
  if (anchored.some(e => e.start < 0)) return;
  return { ...result.data, original, entities: anchored };
}

export function manualQuery(original: string, facts?: Understanding) {
  const terms = new Set(facts?.goals.flatMap(g => g.terms));
  return terms.size ? original + '\n' + [...terms].join(' ') : original;
}

// 语义检索只能扩大候选集。模型提供的术语不能注册命令或授予执行权。
export function retrieve({ source, goal, terms }: Goal) {
  const ids = new Set(terms.map(term => term.toLowerCase()));
  const matches = queryCatalog([source, goal, ...terms].join('\n'));
  return catalog.filter(c => ids.has(c.id.toLowerCase()) || matches.includes(c));
}

// 检索命中只给出候选。模型明确指向带参数的技能，或目标含有对应的数学输入时才要求补槽。
// 不能因为原文与某条能力的说明碰巧共享一个汉字，就把全部候选的输入都当成用户必填项。
export function requirements(facts?: Understanding) {
  const missing = new Map<string, string>();
  let planOnly = false;
  if (facts) {
    planOnly = facts.goals.length > 1;
    for (const goal of facts.goals) {
      const ids = new Set(goal.terms.map(s => s.toLowerCase()));
      for (const c of retrieve(goal)) {
        if (!('fields' in c)) continue;
        const fields = Object.entries(c.fields);
        const requested = ids.has(c.id.toLowerCase()) ||
          facts.entities.some(e => Object.hasOwn(c.fields, e.role) && goal.source.includes(e.source)) ||
          ('expression' in c.fields && /[a-z]\s*(?:\(|\^|²|³)/i.test(goal.source));
        if (!requested) continue;
        planOnly = true;
        for (const [role, label] of fields) {
          if (facts.entities.filter(e => e.role === role).length !== 1) missing.set(role, label);
        }
      }
    }
  }
  return { planOnly, missing: [...missing.values()], roles: [...missing.keys()] };
}
