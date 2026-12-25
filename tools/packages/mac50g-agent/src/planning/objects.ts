import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { outputAuthority, type ObjectPlan } from '../object-plan.js';
import type { LLMResponse, MCPToolInfo } from '../providers/provider.js';
import { retrieve, type Understanding } from './intent.js';
import { withoutSquareQualifier } from './slot-literals.js';
import { checkSource, definitions, matrixRows, missingActions } from './request.js';

// 对象执行器可保留原输入，并能按指定顺序输出多份不同的对象。只向模型公开可用参数，
// 由模型选择输入、计算和输出。程序独立检查来源、依赖、授权和实际可执行的对象类型。
const outputs = z.strictObject({
  action: z.literal('PR1'),
  targets: z.array(z.enum(['input', 'result'])).min(1).max(2)
    .describe('按用户指定的次序列出原输入 input 或计算结果 result。每项只允许一份'),
});

export function objectProposal(facts: Understanding) {
  const candidates = new Set(facts.goals.flatMap(retrieve).map(c => c.id));
  const supported = ['RANM', 'matrix', 'RANK', 'TRN', 'DET'] as const;
  const choices = supported.filter(id => candidates.has(id)).map(id => definitions[id]);
  if (!choices.length) return;
  const schema = z.strictObject({
    steps: z.array(z.union(candidates.has('PR1') ? [...choices, outputs] : choices)).min(1).max(3),
  });
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  const tool: MCPToolInfo = {
    name: 'execute_plan', inputSchema,
    description: '按原文先创建输入对象，计算时用 previous 指向它。仅在用户要求时列出打印目标。',
  };

  function validate(response: LLMResponse): ObjectPlan | undefined {
    if (response.kind !== 'tool_calls' || response.calls.length !== 1 || response.calls[0].name !== tool.name) return;
    const proposal = schema.safeParse(response.calls[0].arguments);
    if (!proposal.success) return;
    const { steps } = proposal.data;
    const clarification = facts.outputTurn === undefined ? undefined : facts.turns?.[facts.outputTurn];
    if (facts.outputTurn !== undefined && !clarification) return;
    if (facts.goals.length !== steps.length || !facts.goals.every((goal, i) => {
      const step = steps[i];
      if (!step || !retrieve(goal).some(c => c.id === step.action)) return false;
      // 尚未选定输出时，首轮提出的依赖仅是假设。只允许末步按用户补充的整句重新绑定对象。
      if ('targets' in step && clarification) return i === steps.length - 1;
      const sources = 'targets' in step ? step.targets.map(role => role === 'input' ? 1 : 2)
        : 'source' in step ? [1] : [];
      return isDeepStrictEqual([...goal.dependsOn].sort(), sources.sort());
    })) return;
    const [input, operation] = steps;
    const output = steps.at(-1);
    if ((input.action !== 'RANM' && input.action !== 'matrix') || !checkSource(facts, input, 1) ||
        !output || !('targets' in output)) return;
    const command = steps.length === 3 && 'source' in operation ? operation : undefined;
    if (steps.length !== (command ? 3 : 2) || command &&
        (command.source !== 'previous' || !checkSource(facts, command, 2))) return;
    if (input.action === 'matrix') {
      const rows = matrixRows(input.value);
      if (rows.length > 10 || rows[0].length > 10 ||
          command?.action === 'DET' && rows.length !== rows[0].length) return;
    } else if (command?.action === 'DET' && input.rows !== input.cols) return;

    const calculation = command?.action;
    const grant = outputAuthority(facts.turns?.[0] ?? facts.original, calculation, clarification);
    if (!grant || !isDeepStrictEqual(output.targets, grant.print)) return;
    // 模型可能把附加计算划进输入或输出目标。用打印宾语之前的整段原文复核，不能只信目标切分。
    const task = command && input.action === 'RANM' ? withoutSquareQualifier(grant.task, facts.goals[0].source) : grant.task;
    if (missingActions(task, command ? [input, command] : [input]).length ||
        command && missingActions(facts.goals[1].source, [command]).length) return;
    return { input, calculation, print: output.targets, preserve: grant.preserve };
  }
  return { tool, schema, validate };
}
