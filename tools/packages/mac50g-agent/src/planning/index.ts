import type { Understanding } from './intent.js';
import { isAbortError, RunStopped } from '../abort.js';
import { AuthorizationDenied } from '../authorization.js';
import type { MCPToolInfo, ToolCall } from '../providers/provider.js';
import { applyCommand, createMatrix, recoverMatrix } from './matrix.js';
import { calculator, check, mainScreen, type Execute, type ObjectRead, type Wake } from './observe.js';
import { planSchema, type Command, type Step } from './request.js';
import { drawCurve } from './plot.js';
import { calculus, setMode, updateField } from './skills.js';

interface Completed {
  step: Step;
  level: 'L1' | 'L2' | 'L3';
  source: string;
  input?: ObjectRead;
  output?: ObjectRead;
  screen?: string;
  recovered?: boolean;
}

interface PlanState {
  phase: 'ready' | 'running' | 'observe' | 'paused' | 'denied' | 'done';
  original: string;
  completed: Completed[];
  remaining: Step[];
  pending?: ToolCall;
  latest?: string;
  issue?: string;
}

function writing(call: ToolCall) {
  return ['press_keys', 'enter_rpn', 'enter_number'].includes(call.name) ||
    (call.name === 'hold_key' && call.arguments.down === true);
}

// 只保存已完整读回的矩阵和一个尚未发送的计算命令。打印和未知写入没有自动恢复路径。
export interface MatrixContinuation {
  previous: Completed;
  next: Exclude<Command, { action: 'PR1' }>;
}

function continuation(state: PlanState): MatrixContinuation | undefined {
  const [previous] = state.completed;
  const [next] = state.remaining;
  if (state.phase !== 'paused' || state.pending || state.completed.length !== 1 || state.remaining.length !== 1 ||
      !['matrix', 'RANM'].includes(previous.step.action) || previous.output?.objectType !== 'matrix' ||
      previous.recovered || !('source' in next) || next.source !== 'previous' || next.action === 'PR1') return;
  return { previous, next };
}

export function createPlanner(intent: string, resume?: MatrixContinuation, wake?: Wake, facts?: Understanding) {
  const { candidates, inputSchema, parse } = planSchema(intent, facts);
  const state: PlanState = { phase: 'ready', original: intent, completed: [], remaining: [] };
  if (resume) {
    parse({ steps: [resume.previous.step, resume.next] });
    state.completed.push(resume.previous);
  }
  const tools: MCPToolInfo[] = [{
    name: 'execute_plan',
    description: '成组执行已核实的步骤。先完整验参，每步核对现场。explore 仅查手册和现场，必须放在最后。',
    inputSchema,
  }];
  const context = [
    '根据下列候选与 execute_plan 的参数定义填写每个槽位，逐项核对原文、限制和目标依赖。检索词不授予权限。',
    '能用 execute_plan 时优先一次提交关联步骤。参数只能来自原题、明确指定的栈顶或上一步对象。缺参先澄清。',
    '多个目标须按原文顺序一次提交，每个目标对应一个可核实的步骤。依赖上一步实际结果用 previous。无法绑定时先澄清。',
    '未覆盖的步骤先查手册、读现场，再逐步调用基础工具，每步等待读回。禁止在拒绝或结果未确定后换工具重试。',
    ...candidates.map(c => `${c.level} ${c.id}（${c.requires}）${c.input} → ${c.output}。${c.effects}。`),
  ].join('\n');

  let serial = 0;
  let needsValidPlan = false;
  async function run(call: ToolCall, execute: Execute): Promise<unknown> {
    const planning = call.name === 'execute_plan';
    if (planning || writing(call)) {
      if (state.phase === 'denied') throw new AuthorizationDenied('此前的操作已被拒绝，不得改用其他工具执行');
      check(state.phase !== 'running', '同一台计算器不能并行执行步骤');
      check(!state.pending, '上一步结果仍不确定，只允许重新观测，请勿重发');
    }
    if (!planning) {
      check(!needsValidPlan || !writing(call), '计划尚未通过原文与参数校验，不可改用基础工具发键。');
      try {
        return await execute(call);
      } catch (error) {
        if (error instanceof AuthorizationDenied) state.phase = 'denied';
        throw error;
      }
    }

    const prior = state.completed.slice().reverse().find(item => item.level !== 'L3');
    let steps: Step[];
    try {
      steps = parse(call.arguments, state.completed.filter(c => c.level !== 'L3').map(c => c.step));
    } catch (error) {
      needsValidPlan = true;
      state.phase = 'paused';
      state.issue = error instanceof Error && error.name !== 'ZodError' ? error.message : '计划参数未通过校验，请核对原题。';
      throw error;
    }
    if (steps.some(s => s.action !== 'explore')) needsValidPlan = false;
    check(!steps.some(step => step.action !== 'explore' &&
      state.completed.some(item => item.step.action === step.action)), '此步骤已执行，请引用已有结果');
    state.remaining = steps.slice();
    state.phase = 'running';
    delete state.issue;

    async function invoke(name: string, args: Record<string, unknown> = {}) {
      const sub = { name, arguments: args, id: call.id + '-' + ++serial };
      if (writing(sub)) state.pending = sub;
      const result = await execute(sub);
      const updated = (result as { display?: { text?: string } } | null)?.display?.text;
      if (updated) state.latest = updated;
      return result;
    }
    const calc = calculator(invoke);
    const start = state.completed.length;
    let previous = prior;
    let expectedDepth: number | undefined;
    let manual: unknown;
    try {
      for (const step of steps) {
        const initialWrite = !resume && !state.completed.length && step.action !== 'explore';
        const { display, status } = await calc.observe(initialWrite ? wake : undefined);
        state.latest = display.text;
        const level = candidates.find(c => c.id === step.action)?.level ?? 'L3';
        const source = 'source' in step ? step.source === 'stack' ? 'stack:1' :
          'step:' + (state.completed.indexOf(previous!) + 1) : 'original';
        const done: Completed = { step, level, source };
        if (step.action === 'explore') {
          manual = await invoke('search_hp50g_manual', { query: step.query });
          done.screen = display.text;
          state.phase = 'observe';
        } else if (step.action === 'plot') {
          check(!previous, '绘图只能从任务起点执行');
          done.screen = await drawCurve(calc, display, step.expression);
        } else if (step.action === 'mode') {
          done.screen = (await setMode(calc, display, step.target)).text;
        } else if (step.action === 'tvm' || step.action === 'window') {
          done.screen = (await updateField(calc, display, step)).text;
        } else {
          const header = mainScreen(display, step.action !== 'PR1');
          const depth = status.stackDepth;
          check(status.stackDepthValid !== false && depth !== undefined, '未确认初始栈深度');
          if (step.action === 'lim' || step.action === 'integral') {
            check(header.angle === 'RAD', '该技能需要弧度模式');
            done.output = await calculus(calc, step, depth);
          } else if (step.action === 'RANM' || step.action === 'matrix') {
            expectedDepth = depth + 1;
            done.output = await createMatrix(calc, step, depth);
          } else {
            const preserve = /保留|不要丢|不消耗|keep|preserve/i.test(intent);
            if (step.source === 'stack' && step.action !== 'PR1') {
              done.input = await calc.stack();
              check(done.input.depth === depth, '已指定的栈顶深度发生变化');
            }
            done.output = await applyCommand(calc, step, done.input ?? previous?.output, preserve);
          }
        }
        previous = done;
        state.completed.push(done);
        state.remaining.shift();
        delete state.pending;
      }
      if (state.phase === 'running') state.phase = 'done';
      return { phase: state.phase, completed: state.completed.slice(start).map(({ input, output, ...item }) => ({
        ...item, result: output?.formula ?? output?.text,
      })), manual };
    } catch (error) {
      state.issue = error instanceof Error ? error.message : '计划中断';
      state.phase = error instanceof AuthorizationDenied ? 'denied' : 'paused';
      if (state.phase !== 'denied' && !isAbortError(error) && !(error instanceof RunStopped)) {
        // 保留原始异常。恢复只记录已发生的写入，不自动发键或跳过下一步检查。
        const reread = await calc.observe().catch(() => undefined);
        state.latest = reread?.display.text;
        const step = state.remaining[0];
        if (step?.action === 'RANM' && state.pending?.arguments.value === 'RANM' &&
            expectedDepth !== undefined && reread?.status.stackDepth === expectedDepth) {
          const output = await recoverMatrix(calc, step, expectedDepth).catch(() => undefined);
          if (output) {
            state.completed.push({ step, level: 'L1', source: 'original', output, recovered: true });
            state.remaining.shift();
            delete state.pending;
          }
        }
      }
      throw error;
    }
  }

  return { tools, context, state, run, continuation: () => continuation(state) };
}
