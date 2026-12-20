import type { VerifiedOperation } from './object-memory.js';

// 动词只描述动作。引用上次操作时仍要从可信记录选出唯一对象，不从聊天内容提取值或权限。
const verbs = {
  打印: 'PR1', 印: 'PR1', 求秩: 'RANK', 求行列式: 'DET', 转置: 'TRN', 求平方: 'square',
  取回: 'recall', 平方: 'square', 相加: 'add', 相减: 'subtract', 相乘: 'multiply', 相除: 'divide',
} as const;
const verb = Object.keys(verbs).join('|');
const repetition = new RegExp('再(?:' + verb + ')|重印|重新打印|\\breprint\\b|\\bprint(?: it)? again\\b', 'i');
export const operationNoun = new RegExp(
  '(?:刚才|刚刚|上一?[轮次]|之前)(' + verb + ')(用的|过的|的)(?:那|这)?(?:个|张|份|组)?' +
  '(矩阵|数组|向量|表达式|公式|字符串|列表|数值|数字|整数|对象|结果|答案|得数|数(?!学))', 'g');

export function referencedIds(source: string, operations: VerifiedOperation[]) {
  const match = [...source.matchAll(operationNoun)][0];
  if (!match) return;
  const action = verbs[match[1] as keyof typeof verbs];
  const result = /结果|答案|得数/.test(match[3]);
  return operations.filter(item => item.action === action).flatMap(item => {
    // 没有派生值的动作只关联被使用的对象。输入输出同类型时，须靠角色消歧。
    if (result) return [item.resultId ?? item.inputId];
    if (match[2] === '用的' || !item.resultId) return [item.inputId];
    return [item.inputId, item.resultId];
  });
}

// 只有本句明确指定的无额外参数动作可省略宾语。次数属于当前指令，不能重放整份计划。
export function repeatedAction(intent: string) {
  const text = intent.trim().replace(/[。！!.]+$/, '').replace(/^(?:请|麻烦)?(?:帮我|给我)?(?:现在)?(?:只)?/, '').trim();
  const cn = text.replace(/\s+/g, '');
  if (/^(?:重印|重新打印)(?:[一1][遍次份])?$/.test(cn) ||
      /^(?:please\s+)?(?:reprint|print(?: it)? again|print one more copy)$/i.test(text)) return 'PR1';
  if (!cn.startsWith('再')) return;
  const body = /^再求[一1]次/.test(cn)
    ? cn.replace(/^再求[一1]次/, '求') : cn.slice(1).replace(/[一1][遍次份]$/, '');
  if (!Object.hasOwn(verbs, body)) return;
  const action = verbs[body as keyof typeof verbs];
  if (action !== 'PR1' && cn.endsWith('份')) return;
  // 变换前后都有可能是同类对象，不能猜要对原数还是结果再做一次变换。
  if (action === 'PR1' || action === 'RANK' || action === 'DET' || action === 'recall') return action;
}

// 有重复意图但动作或份数不清楚时，同一套动词表还用于阻止模型自行补全。
export function mentionsRepetition(intent: string) {
  return repetition.test(intent);
}
