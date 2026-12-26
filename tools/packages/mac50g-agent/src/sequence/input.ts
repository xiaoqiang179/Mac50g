import { HP50G_KEYS } from '@mac50g/shared';
import { z } from 'zod';
import type { MCPToolInfo } from '../providers/provider.js';

// Keep the prototype sequence limits. Device preflight separately checks
// key costs, command support, and permissions.
export const MAX_SEQUENCE_STEPS = 24;

// Parse the original text without JS number conversion. Signs, decimal
// points, and trailing zeros affect device objects.
const decimal = /[+−-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+−-]?\d+)?/;
const complex = `\\( *${decimal.source} *, *${decimal.source} *\\)`;
const scalar = new RegExp(`^(?:${decimal.source}|${complex})$`);
const operation = /^(?:[A-Za-z_Α-Ωα-ω][A-Za-z_0-9Α-Ωα-ω]*(?:→[A-Za-z0-9_]*)?|→[A-Za-z][A-Za-z0-9_]*|[+−×÷*/^=%!<>∂∫√∑≤≥≠-]|<=|>=|==)$/;

// Accept one quoted infix expression or name. Adjacent operands must never
// hide multiple RPN operations in one item.
function algebraic(body: string): string[] | undefined {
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
    } else return;
    name = /^[\p{L}_]/u.test(token);
  }
  return !operand && depth === 0 ? tokens : undefined;
}

// Split only between complete elements. A complex number's comma belongs to that element.
function elements(body: string): string[] | undefined {
  const item = new RegExp(`(${decimal.source}|${complex})(?: *, *| +|$)`, 'y');
  const values: string[] = [];
  while (item.lastIndex < body.length) {
    const match = item.exec(body);
    if (!match) return;
    values.push(match[1]);
  }
  return body.endsWith(',') ? undefined : values;
}

type Literal =
  | { kind: 'integer' | 'real' | 'complex' }
  | { kind: 'algebraic' | 'name'; tokens: string[] }
  | { kind: 'list' | 'vector' | 'matrix'; rows: string[][] };

// Share tokenization across validation and key encoding so a complex
// number never becomes two columns during entry.
export function parseLiteral(text: string): Literal | undefined {
  if (/[^\S ]/u.test(text)) return;
  if (scalar.test(text)) return { kind: text.startsWith('(') ? 'complex' : /[.Ee]/.test(text) ? 'real' : 'integer' };
  const body = text.slice(1, -1).trim();
  if (text.startsWith("'") && text.endsWith("'")) {
    const tokens = algebraic(body);
    if (tokens) return { kind: tokens.length === 1 && /^[\p{L}_]/u.test(tokens[0]) ? 'name' : 'algebraic', tokens };
    return;
  }
  const list = text.startsWith('{') && text.endsWith('}');
  if (!list && !(text.startsWith('[') && text.endsWith(']'))) return;
  if (list || !body.startsWith('[')) {
    const values = elements(body);
    if (values && (list || values.length)) return { kind: list ? 'list' : 'vector', rows: [values] };
    return;
  }
  if (!body.endsWith(']')) return;
  const rows: string[][] = [];
  for (const row of body.slice(1, -1).split(/\] *(?:, *)?\[/)) {
    const values = elements(row.trim());
    if (!values?.length || (rows.length && rows[0].length !== values.length)) return;
    rows.push(values);
  }
  return { kind: 'matrix', rows };
}

// Strict objects make the branches exclusive. Model calls and replay
// share the schema and reject extra fields.
export const sequenceStepSchema = z.union([
  z.strictObject({ push: z.string().min(1).refine(text => !!parseLiteral(text), 'Expected a single complete HP object')
    .describe('一个数、数值列表、向量、矩阵、复数或带单引号的代数式或变量名。保留原文精度') }),
  z.strictObject({ cmd: z.string().regex(operation, 'Expected one command name or operator')
    .describe('单条 HP 命令或运算符，操作数已在栈上') }),
  z.strictObject({ keys: z.array(z.enum(HP50G_KEYS)).min(1)
    .describe('依次按下并释放的真实键名，不自动补 ENTER') }),
]);

export const sequenceInputSchema = z.strictObject({
  steps: z.array(sequenceStepSchema).min(1).max(MAX_SEQUENCE_STEPS),
});
export type SequenceStep = z.infer<typeof sequenceStepSchema>;
export type SequenceInput = z.infer<typeof sequenceInputSchema>;

// Give the model the task budget before input. Show only remaining steps for supplements. Cumulative
// preflight still enforces permissions.
export function sequenceToolAfter(completed: number): MCPToolInfo {
  const remaining = MAX_SEQUENCE_STEPS - completed;
  if (!Number.isSafeInteger(completed) || completed < 0 || remaining < 1) throw Error('No steps remain for submission');
  const schema = completed ? sequenceInputSchema.extend({ steps: sequenceInputSchema.shape.steps.max(remaining) }) : sequenceInputSchema;
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  return {
    name: 'execute_sequence',
    description: '整题累计最多 ' + MAX_SEQUENCE_STEPS + ' 步，还可提交 ' + remaining + ' 步。' +
      '提交前逐步推演栈和副作用，核对全部要求和收尾所需步数。先精简冗余操作，不能把计划截断或假设之后还能追加。' +
      '每步只含 push、cmd、keys 之一。禁止打包程序或多条命令。返回每步栈和最终现场。',
    inputSchema,
  };
}
export const sequenceTool = sequenceToolAfter(0);
