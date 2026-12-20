import type { AgentParams, AgentResult } from './agent.js';
import { isAbortError, throwIfAborted } from './abort.js';
import type { Checkpoint } from './checkpoint.js';
import { createDeviceRunner } from './execution.js';
import { numberKeys } from './number-entry.js';
import type { ObjectRequest } from './object-request.js';
import { applyCommand } from './planning/matrix.js';
import { calculator, check, mainScreen, sameObject, type Calculator, type ObjectRead } from './planning/observe.js';
import { matrixRows } from './planning/request.js';
import { ensureObject } from './planning/restore-object.js';
import { observeTool } from './run-steps.js';
import { readBack } from './verify.js';

function validate(request: ObjectRequest) {
  const { action, target: { output }, operand } = request;
  if (action === 'recall' || action === 'PR1') return;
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

async function apply(calc: Calculator, request: ObjectRequest, input: ObjectRead) {
  const { action, preserve, operand } = request;
  if (action === 'recall') return input;
  if (action === 'RANK' || action === 'TRN' || action === 'DET' || action === 'PR1') {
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

// 只有解析出唯一目标和单一动作时才能进入。没有向模型开放的重录或授权工具。
export async function runObjectRequest(
  params: AgentParams & { checkpoint: Checkpoint }, request: ObjectRequest, keys: string[],
): Promise<AgentResult> {
  const { checkpoint, signal, mcp, log, onEvent } = params;
  const { action, target } = request;
  let toolCallCount = 0;
  const record = { action, objectId: target.id, source: target.action };
  log?.write('object_request', record);
  try {
    throwIfAborted(signal);
    validate(request);
    const host = await mcp.listTools(signal);
    const { run, executor } = createDeviceRunner(params, host, keys, { action, output: target.output });
    const required = ['get_status', 'read_stack', 'read_display_text', 'press_keys'];
    if (action === 'PR1') required.push('read_printer');
    check(required.every(name => executor.tools.some(t => t.name === name)), '宿主缺少本次操作需要的工具');
    const calc = calculator(async (name, args = {}) => {
      const id = 'object-' + ++toolCallCount;
      return observeTool(params, { phase: 'agent' }, { name, args, id },
        () => run({ name, arguments: args, id }));
    });
    checkpoint.setPlan([action], 0);
    const { display } = await calc.observe();
    const header = mainScreen(display, action !== 'recall' && action !== 'PR1');
    check(header.mode === 'RPN', '需要 RPN 主栈');
    if (action === 'PR1') await calc.paper();
    const input = await ensureObject(calc, target.output, request.inPlace);
    const restored = keys.length > 0;
    const output = await apply(calc, request, input);
    const evidence = await readBack(mcp, params.options?.settleMs ?? 400, onEvent, signal);
    check(!evidence.pending && !evidence.readbackError && evidence.environment?.host.stackDepth === output.depth &&
      checkpoint.matchesTop(output), '最终稳定读回与本次操作不符，请核对现场，勿重发');
    const value = output.formula ?? output.text;
    check(value, '无法确认对象内容');
    checkpoint.setPlan([action], 1);
    checkpoint.stageOutputs([{ action, output, sourceId: target.id }]);
    const english = params.language === 'en';
    const source = (english ? 'Object #' : '对象 #') + target.id +
      (restored ? (english ? ' restored by value' : ' 已按原值重录') : (english ? ' matched the stack top' : ' 与栈顶一致'));
    const detail = action === 'PR1' ? (english ? 'Verified one printed copy.' : '已核对纸带新增一份。') :
      (english ? 'Readback' : '计算器读回') + ' **' + value + '**';
    const answer = source + ' · ' + action + '\n\n' + detail;
    const report = { ...evidence, answer, status: 'verified' as const, verified: true, mismatch: false,
      readBack: true, reason: source };
    onEvent?.({ type: 'evidence', ...report });
    log?.write('evidence', report);
    return { ...report, keys, toolCallCount };
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    const reason = error instanceof Error ? error.message : '对象操作未完成';
    const answer = '对象 #' + target.id + ' · ' + action + ' 未核实。' + reason +
      (keys.length ? '。请核对现场，未自动重发。' : '');
    const report = { answer, status: 'failed' as const, verified: false, mismatch: false, readBack: false, reason };
    log?.write('evidence', report);
    onEvent?.({ type: 'evidence', ...report });
    return { ...report, keys, toolCallCount };
  }
}
