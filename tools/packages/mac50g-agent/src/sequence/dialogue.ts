import { z } from 'zod';
import type { MCPToolInfo } from '../providers/provider.js';
import type { SequenceTask } from '../task-verification.js';
import type { SequenceScene } from './preflight.js';
import { sequenceTool } from './input.js';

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
  values: z.array(z.string().min(1)).max(256),
  prints: z.int().min(0).max(24),
});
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
}

// 末轮声明和追问都是本地消息，绝不交给设备或当作任意 MCP 调用。
export function dialogueTools({ access, observed, complete, resolving, canRecap }: DialogueState) {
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
  if (access === 'write' && !complete) tools.push(sequenceTool);
  if (observed) tools.push(tool('finish_task',
    '仅在全部目标完成后报告。values 从栈顶起逐层照录全部新增结果对象的 value 字符串，不含原有层。只读任务填所有层。prints 为本轮各段合计打印次数。', finishClaim));
  return tools;
}
