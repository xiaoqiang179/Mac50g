import { goalRanges, locate, slotRoles, verifiedDefaults } from './grounding.js';
import { z } from 'zod';
import type { LLMResponse, MCPToolInfo } from '../providers/provider.js';
import { catalog, queryCatalog } from './catalog.js';

const quote = z.string().trim().min(1).max(8192);
const term = z.string().trim().min(1).max(80);
const goalNumber = z.int().min(1).max(8);
export const question = z.strictObject({
  goal: goalNumber,
  roles: z.array(term).max(12).describe('仍需确认的参数角色，意图不明时可为空'),
  question: z.string().trim().min(1).max(512).describe('面向用户的简短问题，沿用用户语言，不展示字段名'),
});
export type Question = z.infer<typeof question>;
export const delegation = z.strictObject({
  goal: goalNumber, roles: z.array(term).min(1).max(12),
  source: quote.describe('用户明确委托选择这些参数的本轮原文。缺参本身不表示委托'),
});

const proposal = z.strictObject({
  // manual 和 tutor 只标记未开放的请求，不能退回到代操作。
  route: z.enum(['manual', 'tutor', 'calculator', 'clarify']),
  goals: z.array(z.strictObject({
    source: quote.describe('每个目标逐字摘录对应片段，合起来不重叠地覆盖本轮全文。按执行依赖列目标，保留限定词'),
    goal: z.string().trim().min(1).max(512).describe('独立、可核对的开放目标。追问写在 questions 中'),
    terms: z.array(term).max(8).describe('用于检索的命令、技能标识、同义词或手册术语'),
    dependsOn: z.array(z.int().min(1).max(8)).max(7).describe('依赖的前序目标编号，从 1 开始'),
  })).min(1).max(8),
  entities: z.array(z.strictObject({
    goal: goalNumber.optional(),
    role: term.describe('原文实体的语义角色，已知参数使用其字段名'),
    source: quote.describe('实体的原文片段，保留符号和单位，不在这里换算'),
    occurrence: z.int().min(1).optional().describe('同一片段多次出现时，给出在本轮原文中第几次出现'),
  })).max(48),
  questions: z.array(question).max(12).optional(),
  delegations: z.array(delegation).max(8).optional(),
  constraints: z.array(quote).max(24).describe('用户限制条件的原文片段，包含否定、范围、保留和禁止事项'),
});
const { $schema, ...inputSchema } = z.toJSONSchema(proposal, { io: 'input' });
export const interpretationTool: MCPToolInfo = {
  name: 'interpret_request', description: '提出任务理解供本机核验。不会操作设备。', inputSchema,
};

export const interpretationPrompt = [
  '理解本轮 HP 50g 请求，只调用一次 interpret_request。历史仅供消解指代，不能成为本轮原文或授权。',
  '独立查询原理、用法或资料选 manual，希望自己动手并接受指导或纠错选 tutor。请求同时包含操作和独立问答或跟练时，保留问答或跟练分类，不能只执行操作部分。',
  '用户明确委托操作或观察设备时选 calculator。为完成操作而查阅手册、汇报计算结果仍属于计算任务。',
  '意图或必要信息含糊时选 clarify，是否委托操作不明时单独追问，roles 留空。',
  '按语义将每个要求的结果或动作分别列为开放目标，包括依赖上一步的后续动作。不要把输入参数、环境和禁止事项列作动作。',
  '每项实际操作单列一个目标，多个打印对象合为一步并列出依赖。不能以查询资料代替需要执行的动作。',
  '需追问时保留全部目标和已知参数，逐项填写 questions（目标编号、待补角色、用户问题）。',
  '用户明确委托选择参数时在 delegations 引用原话，只能使用执行器提供的已核实默认值。',
  '原文摘录要完整覆盖本轮，不能漏掉后半句。提取实体及其角色，单独保留所有限制。不得增加用户未要求的操作或补造缺失值。',
  '按角色分别摘录完整表达式和每个带符号的数，不改写原文。矩阵尺寸和对象引用保留原文。未列出的角色可自行命名。',
  '检索词可参考本机技能和命令，也可使用目录以外的术语。此处不规划按键，不给答案。',
  '用简短检索词表达语义，检索词和实体角色均为开放文本。可用的目录索引词包括 ' +
    catalog.map(c => c.id).join('、') + '。不要根据目录猜测必填参数或计算结果。',
].join('\n');

export type Goal = z.infer<typeof proposal>['goals'][number];
export type Understanding = Omit<z.infer<typeof proposal>, 'entities'> & {
  original: string;
  // 首次请求和后续补充独立保存。只有本机可以生成这些出处。
  turns?: string[];
  /** 哪一轮补全了原先未定的输出对象。只用于按那一轮全文复核，不是打印权限。 */
  outputTurn?: number;
  entities: Array<z.infer<typeof proposal>['entities'][number] & { start: number }>;
};

// 只校验模型交回的证据。未覆盖的文字、越界引用或来自历史的参数不能默默降级成另一条可执行请求。
export function readInterpretation(response: LLMResponse, original: string): Understanding | undefined {
  if (response.kind !== 'tool_calls' || response.calls.length !== 1) return;
  const [call] = response.calls;
  if (call.name !== interpretationTool.name) return;
  const result = proposal.safeParse(call.arguments);
  if (!result.success) return;
  const { goals, constraints, entities, questions = [], delegations = [] } = result.data;
  if ([...entities, ...questions, ...delegations].some(e => e.goal && e.goal > goals.length) ||
      delegations.some(d => !original.includes(d.source))) return;
  const ranges = goalRanges(original, goals);
  if (!ranges || constraints.some(s => !original.includes(s))) return;
  for (const [i, { dependsOn }] of goals.entries()) {
    if (new Set(dependsOn).size !== dependsOn.length || dependsOn.some(n => n > i)) return;
    // 允许“动词 + 输入”按数据依赖执行，独立目标不可擅自换序。
    if (i && ranges[i].start < ranges[i - 1].start && !dependsOn.includes(i)) return;
  }
  const expressions = entities.filter(e => e.role === 'expression')
    .map(e => ({ ...e, start: locate(original, e.source, e.occurrence) }));
  const anchored = entities.map(e => ({ ...e, start: locate(original, e.source, e.occurrence,
    e.role === 'expression' ? [] : expressions) }));
  if (anchored.some(e => e.start < 0)) return;
  // 同一个数学输入不能同时充当代选授权。
  if (delegations.some(d => anchored.some(e => e.source.includes(d.source)))) return;
  return { ...result.data, original, turns: [original], entities: anchored };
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

// 检索可以命中多个技能。只有唯一明确的候选才能提供缺参提示，不能把候选的必填项取并集。
export function requirements(facts?: Understanding) {
  const missing = new Map<string, string>();
  const questions: Question[] = [];
  let planOnly = false;
  let standalone: string | undefined;
  if (facts) {
    planOnly = facts.goals.length > 1 || (facts.turns?.length ?? 1) > 1;
    for (const [i, goal] of facts.goals.entries()) {
      const ids = new Set(goal.terms.map(s => s.toLowerCase()));
      const hits = retrieve(goal);
      const named = hits.filter(c => ids.has(c.id.toLowerCase()));
      const entities = facts.entities.filter(e => e.goal ? e.goal === i + 1 : goal.source.includes(e.source));
      const matches = named.length ? named : hits.filter(c =>
        entities.some(e => slotRoles(c.id, e.role).length) ||
        ('fields' in c && 'expression' in c.fields && /[a-z]\s*(?:\(|\^|²|³)/i.test(goal.source)));
      if (matches.length || retrieve({ ...goal, source: '' }).some(c => c.level === 'L1' &&
          c.keywords.some(k => k.length > 1 && [goal.goal, ...goal.terms].join(' ').includes(k)))) planOnly = true;
      if (matches.length !== 1) continue;
      const [c] = matches;
      if ('standalone' in c && facts.goals.length > 1) standalone = c.standalone;
      if (!('fields' in c)) continue;
      const delegated = facts.delegations?.filter(d => d.goal === i + 1).flatMap(d => d.roles) ?? [];
      const defaults = verifiedDefaults(facts, c.id, delegated, i + 1);
      const needed = Object.entries(c.fields).filter(([role]) => !Object.hasOwn(defaults, role) &&
        entities.filter(e => e.role === role).length !== 1);
      if (needed.length) {
        for (const [role, label] of needed) missing.set(role, label);
        questions.push({ goal: i + 1, roles: needed.map(([role]) => role),
          question: '请确认' + needed.map(([, label]) => label).join('、') + '。' });
      }
    }
  }
  return { planOnly, standalone, missing: [...missing.values()], roles: [...missing.keys()], questions };
}
