import type { AgentParams, AgentResult } from './agent.js';
import { isAbortError, throwIfAborted } from './abort.js';
import type { Checkpoint } from './checkpoint.js';
import { createDeviceRunner } from './execution.js';
import { numberKeys } from './number-entry.js';
import type { ObjectBinding } from './authorization.js';
import type { ObjectPlan, PrintTarget } from './object-plan.js';
import type { ObjectOutput, ObjectUse } from './object-memory.js';
import { applyCommand, createMatrix } from './planning/matrix.js';
import { calculator, check, mainScreen, sameObject, type Calculator, type ObjectRead } from './planning/observe.js';
import { matrixRows } from './planning/request.js';
import { ensureObject } from './planning/restore-object.js';
import { observeTool } from './run-steps.js';
import { readBack } from './verify.js';

function validate(request: ObjectPlan, output: ObjectRead) {
  const { calculation: action, operand } = request;
  if (!action) return;
  if (action === 'RANK' || action === 'DET' || action === 'TRN') {
    check(output.objectType === 'matrix', '该命令需要矩阵');
    const rows = matrixRows(output.formula ?? output.text ?? '');
    check(action !== 'DET' || rows.length === rows[0].length, '行列式要求方阵');
  } else {
    check(output.objectType === 'integer', '该续算需要精确整数');
    if (action !== 'square') {
      check(operand && /^(?:0|-?[1-9]\d*)$/.test(operand), '请提供单个十进制整数');
      numberKeys(operand);
      check(action !== 'divide' || operand !== '0', '除数不能为零');
    }
  }
}

async function apply(calc: Calculator, request: ObjectPlan, input: ObjectRead) {
  const { calculation: action, operand } = request;
  const preserve = !!request.preserve || !!request.print?.includes('input');
  if (!action) return input;
  if (action === 'RANK' || action === 'TRN' || action === 'DET') {
    return applyCommand(calc, { action, source: 'previous' }, input, preserve);
  }

  // 二元运算在提交运算符前复核两层，不能把上一条数值答复当作实际操作数。
  const depth = input.depth + Number(preserve);
  if (preserve) mainScreen(await calc.press('enter'));
  if (operand) {
    mainScreen(await calc.pressEntry(numberKeys(operand)));
    const rhs = await calc.stack();
    check(rhs.depth === depth + 1 && rhs.objectType === 'integer' && rhs.text === operand,
      '未确认本轮新操作数');
  }
  const lhs = await calc.stack(operand ? 2 : 1);
  check(lhs.depth === depth + Number(!!operand) && sameObject(input, lhs), '续算前的原对象已变化');
  mainScreen(await calc.press(...(action === 'square' ? ['enter', 'multiply'] : [action])));
  const result = await calc.stack();
  check(result.depth === depth && ['integer', 'real', 'algebraic'].includes(result.objectType ?? '') &&
    (result.text || result.formula), '没有取得本次运算结果');
  if (preserve) check(sameObject(input, await calc.stack(2)), '未确认保留原对象');
  return result;
}

// 只在两层均核实后交换。打印原输入时，派生值暂居第二层，打印后再恢复结果在顶。
async function swap(calc: Calculator, binding: ObjectBinding, top: ObjectRead, below: ObjectRead) {
  async function pair(first: ObjectRead, second: ObjectRead) {
    const a = await calc.stack();
    const b = await calc.stack(2);
    check(a.depth === top.depth && b.depth === top.depth && sameObject(a, first) && sameObject(b, second),
      '两层对象的顺序或内容已变化，停止执行');
    return a;
  }
  await pair(top, below);
  binding.current = { action: 'SWAP', output: top };
  mainScreen(await calc.rpn('SWAP'));
  return pair(below, top);
}

async function acquire(calc: Calculator, request: ObjectPlan, depth: number) {
  const input = request.input;
  if ('id' in input) return ensureObject(calc, input.output, request.inPlace);
  if (input.action !== 'stack') return createMatrix(calc, input, depth);
  const current = await calc.stack();
  check(current.depth === depth, '未确认当前栈顶');
  check(current.objectType === 'matrix', '当前栈顶不是所需的矩阵');
  return current;
}

// 原地使用已确认对象时不重录。第 2 层可以通过现有的双向交换路径使用，不移动其他层。
async function locate(calc: Calculator, saved: ObjectRead, depth: number) {
  const top = await calc.stack();
  check(top.depth === depth, '未确认当前栈深度');
  if (sameObject(saved, top)) return { input: top };
  const below = depth > 1 ? await calc.stack(2) : undefined;
  check(below && below.depth === depth && sameObject(saved, below),
    '无法在栈顶两层核实上次的操作对象，未改栈。请用 /objects 确认对象编号。');
  return { input: below, above: top };
}

// 所有步骤共享同一输入锁、预算和按对象分配的打印权限。仅本机在确认上一步后绑定下一步。
export async function runObjectRequest(
  params: AgentParams & { checkpoint: Checkpoint }, request: ObjectPlan, keys: string[],
): Promise<AgentResult> {
  const { checkpoint, signal, mcp, log, onEvent } = params;
  const { calculation, input: source, print = [] } = request;
  const saved = 'id' in source ? source : undefined;
  const actions = [...(saved ? [] : [source.action]), ...(calculation ? [calculation] : []), ...print.map(() => 'PR1')];
  if (!actions.length) actions.push('recall');
  let toolCallCount = 0;
  let computed: string | undefined;
  const printed: PrintTarget[] = [];
  const title = (saved ? '对象 #' + saved.id + ' · ' : '') + actions.join(' → ');
  log?.write('object_request', { actions, objectId: saved?.id, source: source.action, print });
  try {
    throwIfAborted(signal);
    check(new Set(print).size === print.length && print.every(role =>
      role === 'input' || (role === 'result' && calculation)), '打印目标重复或没有对应的计算结果');
    if (saved) validate(request, saved.output);
    const host = await mcp.listTools(signal);
    const binding: ObjectBinding = {};
    const { run, executor, wake } = createDeviceRunner(params, host, keys, binding);
    const required = ['get_status', 'read_stack', 'read_display_text', 'press_keys'];
    if (print.length) required.push('read_printer');
    check(required.every(name => executor.tools.some(t => t.name === name)), '宿主缺少本次操作需要的工具');
    const calc = calculator(async (name, args = {}) => {
      const id = 'object-' + ++toolCallCount;
      return observeTool(params, { phase: 'agent' }, { name, args, id },
        () => run({ name, arguments: args, id }));
    });
    checkpoint.setPlan(actions, 0);
    const { display, status } = await calc.observe(wake);
    const header = mainScreen(display, !!calculation || !saved);
    check(header.mode === 'RPN', '需要 RPN 主栈');
    check(status.stackDepthValid !== false && status.stackDepth !== undefined, '未确认初始栈深度');
    if (print.length) await calc.paper();
    // 离栈重录先绑定已核实的原值。此阶段不能打印或计算，直到两层身份复核通过。
    if (saved) binding.current = { action: 'recall', output: saved.output };
    const beforeAcquire = keys.length;
    const located = saved && request.inPlace && print.length && !calculation
      ? await locate(calc, saved.output, status.stackDepth) : undefined;
    const input = located?.input ?? await acquire(calc, request, status.stackDepth);
    if (located?.above) mainScreen(display);
    const restored = saved && keys.length > beforeAcquire;
    if (!saved) validate(request, input);
    const outputs: ObjectOutput[] = [];
    const uses: ObjectUse[] = [];
    if (!saved) {
      outputs.push({ action: source.action, output: input });
      checkpoint.setPlan(actions, 1);
    }
    let output = located?.above ?? input;
    if (calculation) {
      binding.current = { action: calculation, output: input };
      output = await apply(calc, request, input);
      computed = output.formula ?? output.text;
      outputs.push({ action: calculation, output, sourceId: saved?.id, fromPrevious: !saved });
      checkpoint.setPlan(actions, actions.length - print.length);
    } else if (saved && !print.length) {
      outputs.push({ action: 'recall', output, sourceId: saved.id });
    }
    binding.prints = print.map(role => ({ role, output: role === 'input' ? input : output }));
    for (const role of print) {
      const below = !!located?.above || (!!calculation && role === 'input');
      const target = below ? await swap(calc, binding, output, input) : output;
      binding.current = { action: 'PR1', output: target, role };
      const observed = await applyCommand(calc, { action: 'PR1', source: 'previous' }, target, false);
      const reference = role === 'result' ? { index: outputs.length - 1 } : saved ? { id: saved.id } : { index: 0 };
      uses.push({ action: 'PR1', target: reference, observed });
      printed.push(role);
      if (below) await swap(calc, binding, target, output);
      checkpoint.setPlan(actions, actions.length - print.length + printed.length);
    }
    binding.current = undefined;
    const evidence = await readBack(mcp, params.options?.settleMs ?? 400, onEvent, signal);
    check(!evidence.pending && !evidence.readbackError && evidence.environment?.host.stackDepth === output.depth &&
      checkpoint.matchesTop(output), '最终稳定读回与本次操作不符，请核对现场，勿重发');
    const value = output.formula ?? output.text;
    check(value, '无法确认对象内容');
    checkpoint.setPlan(actions, actions.length);
    checkpoint.stageOutputs(outputs, uses);
    const english = params.language === 'en';
    const reason = saved ? (english ? 'Object #' : '对象 #') + saved.id +
      (located?.above ? (english ? ' matched level 2, stack order restored' : ' 与第 2 层一致，已恢复原栈顺序') :
        restored ? (english ? ' restored by value' : ' 已按原值重录') : (english ? ' matched the stack top' : ' 与栈顶一致'))
      : actions.join(' → ');
    const lines = [saved ? reason + ' · ' + actions.join(' → ') : reason];
    if (!print.length || calculation) {
      const label = calculation === 'RANK' ? (english ? 'Rank' : '矩阵的秩为') :
        calculation === 'DET' ? (english ? 'Determinant' : '行列式的值为') : (english ? 'Readback' : '计算器读回');
      lines.push(label + ' **' + value + '**');
    }
    if (print.length) {
      const original = input.objectType === 'matrix' ? '原矩阵' : '原对象';
      const labels = print.map(role => role === 'result' ? '计算结果' : original);
      lines.push(english ? 'Verified one printed copy of the ' + print.join(' and one of the ') + '.' :
        print.length === 1 ? '已核对纸带新增一份' + labels[0] + '。' : '已按顺序核对纸带新增的' + labels.join('和') + '，各一份。');
      if (calculation && print.includes('input')) {
        lines.push(english ? 'The result is on top, with the input at level 2.' : '计算结果在栈顶，' + original + '保留在第 2 层。');
      }
    }
    const answer = lines.join('\n\n');
    const report = { ...evidence, answer, status: 'verified' as const, verified: true, mismatch: false,
      readBack: true, reason };
    onEvent?.({ type: 'evidence', ...report });
    log?.write('evidence', report);
    return { ...report, keys, toolCallCount };
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    const reason = error instanceof Error ? error.message : '对象操作未完成';
    const detail = (computed ? '计算器已读回 ' + computed + '。' : '') +
      (printed.length ? '已核实' + (printed.length === 1 ? '一' : '两') + '份纸带。' : '') +
      (print.length > 1 ? print.map(role => (role === 'input' ? '原对象' : '计算结果') +
        (printed.includes(role) ? '打印已核实。' : '打印未核实。')).join('') :
        print.length && !printed.length ? '打印未核实。' : '');
    const answer = title + ' 未完成。' + detail + reason + (keys.length ? '。请核对现场，未自动重发。' : '');
    const report = { answer, status: 'failed' as const, verified: false, mismatch: false, readBack: false, reason };
    log?.write('evidence', report);
    onEvent?.({ type: 'evidence', ...report });
    return { ...report, keys, toolCallCount };
  }
}
