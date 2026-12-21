import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { ObjectPlan } from '../object-plan.js';
import type { LLMResponse, MCPToolInfo } from '../providers/provider.js';
import { retrieve, type Understanding } from './intent.js';
import { validateSlots } from './grounding.js';
import { definitions } from './request.js';

// 对象执行器可保留原输入，并能按指定顺序输出多份不同的对象。只向模型公开可用参数，
// 本机独立核对出的输入、操作和打印授权不进入提示，也不在缺参时替模型补值。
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

  function validate(response: LLMResponse, grant: ObjectPlan): ObjectPlan | undefined {
    if (response.kind !== 'tool_calls' || response.calls.length !== 1 || response.calls[0].name !== tool.name) return;
    const proposal = schema.safeParse(response.calls[0].arguments);
    if (!proposal.success) return;
    const { steps } = proposal.data;
    const expected = [grant.input,
      ...(grant.calculation ? [{ action: grant.calculation, source: 'previous' }] : []),
      ...(grant.print ? [{ action: 'PR1', targets: grant.print }] : []),
    ];
    if (!isDeepStrictEqual(steps, expected)) return;
    if (facts.goals.length !== steps.length || !facts.goals.every((goal, i) => {
      const step = steps[i];
      if (!step || !retrieve(goal).some(c => c.id === step.action)) return false;
      const sources = 'targets' in step ? step.targets.map(role => role === 'input' ? 1 : 2)
        : 'source' in step ? [1] : [];
      return isDeepStrictEqual([...goal.dependsOn].sort(), sources.sort());
    })) return;
    const [input, operation] = steps;
    if ((input.action !== 'RANM' && input.action !== 'matrix') || !validateSlots(facts, input, [], 1)) return;
    const calculation = operation && 'source' in operation ? operation.action : undefined;
    const last = steps.at(-1);
    const print = last && 'targets' in last ? last.targets : undefined;
    return { input, calculation, print, preserve: grant.preserve };
  }
  return { tool, schema, validate };
}
