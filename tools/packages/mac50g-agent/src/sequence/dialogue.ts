import { z } from 'zod';
import type { MCPToolInfo } from '../providers/provider.js';
import type { SequenceEvidence, SequenceTask } from '../task-verification.js';
import type { SequenceScene } from './preflight.js';
import { MAX_SEQUENCE_STEPS, sequenceTool, sequenceToolAfter } from './input.js';

// 只有隔离控制器能注入。未提供可信目标时仍能问清需求，模型不能自行构造权限或开关。
export interface SequenceTrial {
  revision: string;
  ready: boolean;
  task?: SequenceTask;
  // 仅本机可把这轮补充接到同一待办。与旧任务无关的新问题不能自动拼接。
  continuation?: boolean;
  // 引用上一版已核实的栈层。只核实对象归属，所有动作仍由本轮许可重新批准。
  reference?: string;
  // 人工核准的完整提案只能恢复原后缀。隔离脚本没有这条从用户界面获得的许可。
  reviewedSteps?: import('./input.js').SequenceStep[];
  readOnly?: boolean;
  cas?: SequenceScene['cas'];
}

// 评测、网页及直接调用 runAssistant 都须在接触外部服务前拒绝非脚本提供者。
export function isTrialProvider(name: string) {
  return ['script', 'mock', 'offline', 'fake'].includes(name);
}

export const finishClaim = z.strictObject({
  // 原始字段只核验已批准的设备效果，不能用它们替代原题核对或用户答复。
  values: z.array(z.string().min(1)).max(256)
    .describe('从栈顶起逐层照录全部新增结果的原始 value，不含保留的旧层。只读时填所有层。'),
  prints: z.int().min(0).max(24).describe('整题各段已确认的打印总次数。'),
  checks: z.array(z.strictObject({
    requirement: z.string().trim().min(1).max(8000).describe('原题的一项要求，含限制、需验证和需告诉用户的事项。'),
    status: z.enum(['met', 'missing', 'uncertain']).describe('已满足、明确缺项、证据不足。验证得到否定结论也可以完成验证。'),
    evidence: z.array(z.string().min(1).max(24)).max(64)
      .describe('引用本题实际回执。met 至少一条，无依据时填空数组并报告缺项或无法确定。'),
    finding: z.string().trim().min(1).max(2048).describe('有证据的简短结论或具体缺口，不写推理过程。'),
  })).min(1).max(64),
  answer: z.string().trim().min(1).max(16384)
    .describe('直接回答原题，先说结论，再给必要依据和未完成项。{{sN.M}} 或 {{fM}} 会自动替换成实测值，' +
      '不要再手写一遍同一数值。已展示的对象可用名称指代。证据编号留在 checks，正文用自然语言。'),
});
export type FinishClaim = z.infer<typeof finishClaim>;

// 请求补提案本身没有操作参数，也不签发写入许可。只在已核实的常规审阅后提供一次。
export const finishWithSupplement = finishClaim.extend({
  requestSupplement: z.boolean().optional().describe(
    '明确缺少用户要求的设备操作且可以安全补做时，列为 missing 并置 true，下一轮仅提议新增步骤重新审阅。' +
    '只缺说明或结论时直接用已有证据答复。answer 须说明当前已完成和仍欠缺的部分。'),
}).refine(claim => !claim.requestSupplement || claim.checks.some(item => item.status === 'missing'));

function finishDescription(execution?: SequenceEvidence['execution']) {
  const lines = [
    '对照用户完整原题和已确认的补充逐项核对，不能只检查自己的提案。即使有遗漏也要如实报告。',
    '引用编号均从 1 起。final 为最终栈，fM 为 values 对应的第 M 层，lcd 为最终屏幕。',
    'sN 为整题累计第 N 步操作，sN.M 为该步执行后的第 M 层，pN 为第 N 份打印，preserved 为旧栈完整保留。',
    'evidence 填编号本身。finding 只能插入本项列出的栈值。answer 可直接用 {{fM}} 插入已申报的终栈值。',
    '使用 {{sN.M}} 插入中间值时，须在 evidence 中写明 sN.M，不要只写 sN。不能引用历史或未执行的操作。',
  ];
  // 这里只给本次执行事实，不能从许可向模型泄露预设目标或参考步骤。
  if (execution) lines.push(
    '区分动作发生的时机和输出项目的排列顺序。原题有先后条件时，单独引用前后动作的实际步号核对。' +
    '已经违反的时序标为 missing，答复说明实际经过，不得重做来掩盖。',
    '累计核实的回执摘要。actions 为各步实际生效的动作，空数组表示该步尚无完整动作。' + JSON.stringify(execution.summary),
  );
  return lines.join('\n');
}

export const question = z.strictObject({ question: z.string().trim().min(1).max(500) });
export const pause = z.strictObject({ reason: z.enum(['manual', 'tutor', 'mixed', 'unsupported', 'cancel']) });
export const read = z.strictObject({});
export const relation = z.strictObject({ action: z.enum(['continue', 'new']) });

function tool(name: string, description: string, schema: z.ZodType): MCPToolInfo {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  return { name, description, inputSchema };
}

interface DialogueState {
  access: 'write' | 'read' | 'none';
  observed: boolean;
  complete: boolean;
  resolving: boolean;
  canRecap: boolean;
  execution?: SequenceEvidence['execution'];
  canSupplement?: boolean;
  completedSteps?: number;
}

// 末轮声明和追问都是本地消息，绝不交给设备或当作任意 MCP 调用。
export function dialogueTools({ access, observed, complete, resolving, canRecap, execution, canSupplement, completedSteps = 0 }: DialogueState) {
  const tools = [
    tool('ask_user', '缺少必要信息时只提出一个具体问题，不执行任何操作。', question),
    tool('pause_request', '暂停手册问答、跟练、混合或无法支持的请求。用户取消待办时用 cancel。', pause),
  ];
  if (resolving) {
    tools.push(tool('resolve_turn', '先判断用户回复是补充待办（continue）还是独立新题（new）。不能用新题继承上轮的许可。', relation));
    return tools;
  }
  if (canRecap && !observed && !complete) {
    tools.push(tool('read_recap', '只回顾本会话上次任务的实际按键和读回，直接向用户展示记录并结束。不能查询当前设备。', read));
  }
  if (access !== 'none' && !observed) tools.push(tool('read_calculator', '只读取当前栈和 LCD，不改动计算器。', read));
  if (access === 'write' && !complete && completedSteps < MAX_SEQUENCE_STEPS) {
    tools.push(completedSteps ? sequenceToolAfter(completedSteps) : sequenceTool);
  }
  if (observed) tools.push(tool('finish_task', finishDescription(execution), canSupplement ? finishWithSupplement : finishClaim));
  return tools;
}
