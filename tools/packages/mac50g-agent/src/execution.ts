import { requirements } from './planning/intent.js';
import { planAnswer } from './plan-answer.js';
import type { AgentParams } from './agent.js';
import { AuthorizationDenied, type ObjectBinding } from './authorization.js';
import { createPlanner, type MatrixContinuation } from './planning/index.js';
import { createWake } from './planning/wake.js';
import { coversGoals, missingActions } from './planning/request.js';
import type { ObjectOutput, ObjectUse } from './object-memory.js';
import { observeTool } from './run-steps.js';
import { createTaskVerification } from './task-verification.js';
import { createToolExecutor } from './tool-executor.js';
import type { MCPToolInfo, ToolCall } from './providers/provider.js';
import type { ReadBack } from './verify.js';
import { assessConsistency } from './verification.js';

// 计划、基础工具和引用会话对象的操作共用参数、预算与输入授权。
export function createDeviceRunner(
  params: AgentParams, host: MCPToolInfo[], keys: string[], binding: ObjectBinding = {},
) {
  const { signal, intent, mcp, options } = params;
  const authority = params.understanding?.turns?.[0] ?? intent;
  const executor = createToolExecutor(host, {
    mcp, intent: authority, keys, signal, binding, lookupManual: params.lookupManual,
    vision: !!options?.vision, settleMs: options?.settleMs ?? 400,
  });
  const task = createTaskVerification(intent, mcp, signal, params.preparedPlan?.limit);
  let remaining = 512;
  const run = (input: ToolCall) => {
    if (--remaining < 0) throw new AuthorizationDenied('超过本轮工具调用上限，已停止输入。');
    return task.execute(input, executor.execute);
  };
  return { executor, task, run, wake: createWake(authority, keys, binding, signal) };
}

export function createExecution(
  params: AgentParams, host: MCPToolInfo[], keys: string[], resume?: MatrixContinuation,
) {
  const { intent, options, checkpoint } = params;
  const variant = options?.variant ?? 'full';
  const { executor, task, run, wake } = createDeviceRunner(params, host, keys);
  const semantic = variant !== 'react' && variant !== 'no-semantic';
  const supportsPlan = ['get_status', 'read_stack', 'read_display_text', 'press_keys'].every(
    name => host.some(tool => tool.name === name));
  const planner = supportsPlan && variant !== 'react' && variant !== 'no-plan' ? createPlanner(intent, resume, wake, params.understanding) : undefined;
  const planOnly = !!params.preparedPlan || requirements(params.understanding).planOnly;
  const tools = executor.tools.filter(t =>
    (!planOnly || !['press_keys', 'hold_key', 'enter_number', 'enter_rpn'].includes(t.name)) &&
    (semantic || !['enter_number', 'enter_rpn'].includes(t.name)));
  if (planner) tools.push(...planner.tools);
  const allowed = new Set(tools.map(t => t.name));
  let lastPlanKeys = -1;

  async function execute(call: ToolCall, iteration: number) {
    if (!allowed.has(call.name)) throw new Error('本轮未开放工具 ' + call.name);
    if (!planner) return run(call);
    if (call.name !== 'execute_plan') return planner.run(call, run);
    try {
      const result = await planner.run(call, child => observeTool(params, { phase: 'agent', iteration },
        { id: child.id, name: child.name, args: child.arguments }, () => run(child)));
      lastPlanKeys = keys.length;
      return result;
    } finally {
      const { completed, remaining, phase } = planner.state;
      const actions = [...completed.map(item => item.step), ...remaining].map(step => step.action);
      checkpoint?.setPlan(actions, completed.length, planner.continuation());
      params.log?.write('plan', { phase, actions, completed: completed.length });
    }
  }

  function plottedCurve() {
    const plan = planner?.state;
    const last = plan?.completed.at(-1)?.step;
    if (plan?.phase === 'done' && last?.action === 'plot' && keys.length === lastPlanKeys) return last.expression;
  }

  function assess(answer: string, evidence: ReadBack, depth?: number) {
    const verdict = task.assess(answer, evidence, keys, depth);
    const plan = planner?.state;
    if (plan?.phase === 'paused' || plan?.pending) {
      const reason = plan.issue || '计划尚有未核实的输入，已暂停。';
      return { ...verdict, verified: false, mismatch: false, status: 'failed' as const, answer: reason, reason };
    }
    const steps = plan?.completed.map(item => item.step) ?? [];
    if (planOnly && (plan?.phase !== 'done' || !coversGoals(params.understanding, steps) ||
        !steps.some(s => s.action !== 'explore'))) {
      const reason = params.language === 'en'
        ? 'The complete request and its dependencies have not been verified.'
        : '尚未核实原题的全部目标及其依赖，不能确认任务完成。';
      return { ...verdict, verified: false, mismatch: false, status: 'insufficient' as const, reason, answer: reason };
    }
    if (task.wantsSound) return verdict;
    // 绘图以真实 LCD 为依据，其余计算步骤核对稳定栈顶。
    const curve = plottedCurve();
    if (plan && curve && evidence.curve === curve) {
      const reason = '已核对两轴范围和稳定 LCD 曲线。';
      const answer = planAnswer(plan.completed.map(item => item.step), keys, 'Y1(X)=' + curve, params.language);
      return { ...verdict, verified: true, readBack: true, mismatch: false, status: 'verified' as const, reason, answer };
    }
    const output = plan?.completed.at(-1)?.output;
    const value = output?.formula ?? output?.text;
    if (plan?.phase !== 'done' || keys.length !== lastPlanKeys || !value) return verdict;
    if (verdict.status !== 'verified' && verdict.status !== 'readback') return verdict;
    if (evidence.environment?.host.stackDepth !== output?.depth ||
        value !== (evidence.stack?.formula ?? evidence.stack?.text)) {
      const reason = '计划结束后栈顶或深度发生变化，无法核实结果。';
      return { ...verdict, verified: false, status: 'insufficient' as const, reason, answer: reason };
    }

    const programAnswer = planAnswer(steps, keys, value, params.language);
    const claim = assessConsistency(answer, evidence);
    if (claim.mismatch) return { ...verdict, ...claim, status: 'mismatch' as const,
      answer: '最终声明不一致，当前读回 ' + value };
    const missing = missingActions(intent, steps);
    if (missing.length) {
      const reason = params.language === 'en'
        ? 'Execution of ' + missing.join(', ') + ' is unconfirmed.'
        : '尚未核实 ' + missing.join('、') + ' 的执行。';
      return { ...verdict, verified: false, status: 'readback' as const, reason, answer: programAnswer + '\n\n' + reason };
    }
    const status = claim.verified ? 'verified' as const : 'readback' as const;
    if (claim.verified && checkpoint) {
      const outputs: ObjectOutput[] = [];
      const uses: ObjectUse[] = [];
      for (const { step, input, output } of plan.completed) {
        if (input) outputs.push({ action: 'read_stack', output: input });
        if (!output) continue;
        if (step.action === 'PR1') {
          if (step.source === 'stack') outputs.push({ action: 'read_stack', output });
          uses.push({ action: step.action, target: { index: outputs.length - 1 }, observed: output });
        } else {
          outputs.push({ action: step.action, output, fromPrevious: !!input ||
            ('source' in step && step.source === 'previous') });
        }
      }
      checkpoint.stageOutputs(outputs, uses);
    }
    return { ...verdict, ...claim, status, answer: programAnswer };
  }

  return { tools, context: planner?.context, execute, assess, plottedCurve,
    useLocalAnswer: () => task.wantsSound || !!plottedCurve() || !!planner?.state.completed.at(-1)?.output };

}

/** 仅在控制器已经选定隔离模式后调用。旧规划器、裸键和设备句柄都不进入模型工具表。 */
export function sequenceExecutor(params: Pick<AgentParams, 'signal' | 'options' | 'mcp'>,
    host: MCPToolInfo[], keys: string[], sequence: import('./sequence/execute.js').SequenceAuthorization) {
  return createToolExecutor(host, {
    sequence, mcp: params.mcp, keys, signal: params.signal, timeoutMs: params.options?.timeoutMs,
    vision: true, settleMs: 0,
  });
}
