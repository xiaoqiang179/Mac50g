import { HP50G_KEYS } from '@mac50g/shared';
import { z } from 'zod';
import type { MCPToolInfo } from '../providers/provider.js';

// 沿用原型的整段边界。按键成本、可执行命令与授权另由设备预检核对。
export const MAX_SEQUENCE_STEPS = 24;

// 只辨认原文，不转为 JS 数值。符号、小数点和尾随零会影响设备上的对象。
const decimal = /[+−-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+−-]?\d+)?/;
const complex = `\\( *${decimal.source} *, *${decimal.source} *\\)`;
const scalar = new RegExp(`^(?:${decimal.source}|${complex})$`);
const operation = /^(?:[A-Za-z_Α-Ωα-ω][A-Za-z_0-9Α-Ωα-ω]*(?:→[A-Za-z0-9_]*)?|→[A-Za-z][A-Za-z0-9_]*|[+−×÷*/^=%!<>∂∫√∑≤≥≠-]|<=|>=|==)$/;

// 引号内只接受单个中缀表达式或名称。相邻操作数不能把多条 RPN 指令藏在同一项中。
function algebraic(body: string): boolean {
  const tokens = body.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+−-]?\d+)?|[\p{L}_][\p{L}_0-9]*|[^ ]/gu) ?? [];
  let operand = true;
  let depth = 0;
  let name = false;
  for (const token of tokens) {
    if (token === '(' && (operand || name)) {
      depth++;
      operand = true;
    } else if (token === ')' && !operand && depth > 0) {
      depth--;
    } else if (operand && /^[+−-]$/.test(token)) {
      continue;
    } else if (operand && (/^[\p{L}_]/u.test(token) || scalar.test(token))) {
      operand = false;
    } else if (!operand && (/^[+−×÷*/^=<>-]$/.test(token) || (token === ',' && depth > 0))) {
      operand = true;
    } else return false;
    name = /^[\p{L}_]/u.test(token);
  }
  return !operand && depth === 0;
}

// 只在完整元素之间切分，复数的内部逗号不是列分隔符。
function width(body: string): number {
  const item = new RegExp(`(?:${decimal.source}|${complex})(?: *, *| +|$)`, 'y');
  let count = 0;
  while (item.lastIndex < body.length) {
    if (!item.test(body)) return 0;
    count++;
  }
  return body.endsWith(',') ? 0 : count;
}

function singleObject(text: string): boolean {
  if (/[^\S ]/u.test(text)) return false;
  if (scalar.test(text)) return true;
  const body = text.slice(1, -1).trim();
  if (text.startsWith("'") && text.endsWith("'")) return algebraic(body);
  if (text.startsWith('{') && text.endsWith('}')) return !body || width(body) > 0;
  if (!text.startsWith('[') || !text.endsWith(']')) return false;
  if (!body.startsWith('[')) return width(body) > 0;
  if (!body.endsWith(']')) return false;
  const rows = body.slice(1, -1).split(/\] *(?:, *)?\[/);
  const columns = width(rows[0].trim());
  return columns > 0 && rows.every(row => width(row.trim()) === columns);
}

// 严格对象使三个分支互斥。模型和回放共用同一份定义，额外字段不能被静默丢弃。
export const sequenceStepSchema = z.union([
  z.strictObject({ push: z.string().min(1).refine(singleObject, '需要单个完整的 HP 对象')
    .describe('一个数、数值列表、向量、矩阵、复数或带单引号的代数式或变量名。保留原文精度') }),
  z.strictObject({ cmd: z.string().regex(operation, '需要一个命令名或运算符')
    .describe('单条 HP 命令或运算符，操作数已在栈上') }),
  z.strictObject({ keys: z.array(z.enum(HP50G_KEYS)).min(1)
    .describe('依次按下并释放的真实键名，不自动补 ENTER') }),
]);

export const sequenceInputSchema = z.strictObject({
  steps: z.array(sequenceStepSchema).min(1).max(MAX_SEQUENCE_STEPS),
});
export type SequenceStep = z.infer<typeof sequenceStepSchema>;
export type SequenceInput = z.infer<typeof sequenceInputSchema>;

const { $schema, ...inputSchema } = z.toJSONSchema(sequenceInputSchema, { io: 'input' });
export const sequenceTool = {
  name: 'execute_sequence',
  description: '按序提交一段计算器操作，每步只含 push、cmd、keys 之一。禁止打包程序或多条命令。返回每步栈和最终现场。',
  inputSchema,
} satisfies MCPToolInfo;
