import { canonicalExpression } from '../limit-expression.js';
import { numberKeys } from '../number-entry.js';
import { check, mainScreen, selected, type Calculator, type Display } from './observe.js';
import type { Step } from './request.js';

export async function setMode(calc: Calculator, display: Display, target: 'RPN' | 'ALG') {
  const before = mainScreen(display, false);
  if (before.mode === target) return display;
  const choice = target === 'ALG' ? 'Algebraic' : 'RPN';
  const current = target === 'ALG' ? 'RPN' : 'Algebraic';
  const form = await calc.press('mode');
  check(form.text.includes('Operating Mode') && form.text.includes('F2: CHOOS') &&
    selected(form).text === current, '操作模式字段未选中');
  const options = await calc.press('soft2');
  check(options.text.includes('CALCULATOR MODES') && selected(options).text === current, '未打开模式选择框');
  const chosen = await calc.press(target === 'ALG' ? 'up' : 'down');
  check(selected(chosen).text === choice && chosen.text.includes('F6: OK'), '模式选项不符');
  const confirmation = await calc.press('soft6');
  check(confirmation.text.includes('Operating Mode') && selected(confirmation).text === choice &&
    confirmation.text.includes('F6: OK'), '未确认目标模式');
  const result = await calc.press('soft6');
  const after = mainScreen(result, false);
  check(after.mode === target && after.angle === before.angle && after.exact === before.exact &&
    after.base === before.base, '模式切换结果不符');
  return result;
}

// 来自隔离 ROM 的 finance-01 和 stats-10。定位依据包括标题、焦点提示与选中项。
export async function updateField(
  calc: Calculator, display: Display, step: Extract<Step, { action: 'tvm' | 'window' }>,
) {
  const tvm = step.action === 'tvm';
  const title = tvm ? 'TIME VALUE OF MONEY' : 'PLOT WINDOW';
  check(display.text.startsWith(title), '未确认目标表单');
  const otherFields = (text: string) => text.split('\n').slice(1, 5).join('\n')
    .replace(tvm ? /^PV:.*$/m : /^(H[−-]View:\s*\S+)\s+\S+$/m, tvm ? '' : '$1')
    .replaceAll(/\s/g, '');
  const before = otherFields(display.text);
  if (!tvm && display.text.includes('Enter minimum horizontal value')) {
    check(selected(display).x === 29, '无法确定横轴左端点');
    display = await calc.press('right');
  }
  const prompt = tvm ? 'Enter present value' : 'Enter maximum horizontal value';
  const { x, y } = selected(display);
  check(display.text.includes(prompt) && x === (tvm ? 20 : 98) && y === (tvm ? 18 : 9), '表单焦点不符');
  const after = await calc.field(step.value, x, y);
  check(after.text.startsWith(title) && otherFields(after.text) === before, '无法确认其他字段保持原值');
  return after;
}

// calc-01 至 calc-04 的已核实输入序列。答案不在步骤定义中。
const formulas = new Map([
  ['SIN(X)', 'variable sine'],
  ['SIN(X)/X', 'variable sine variable divide'],
  ['(SIN(X)-X)/X^3', 'variable sine variable subtract variable enter three power divide'],
  ['(X^2-4)/(X-2)', 'variable leftShift squareRoot four subtract variable enter two subtract divide'],
]);

export function supportsLimit(request: { expression: string; variable: string; point: string }) {
  return request.variable === 'X' && formulas.has(request.expression) && /^\d+$/.test(request.point);
}

export async function calculus(
  calc: Calculator, step: Extract<Step, { action: 'lim' | 'integral' }>, depth: number,
) {
  if (step.action === 'lim') {
    const expression = canonicalExpression(step.expression)!;
    const path = formulas.get(expression);
    check(path && supportsLimit({ ...step, expression }), '未核实此极限的直接录入路径');
    mainScreen(await calc.press(...path.split(' ')));
    const formula = await calc.stack();
    check(formula.depth === depth + 1 && formula.formula === expression, '原式录入不符');
    mainScreen(await calc.press('variable', 'enter', ...numberKeys(step.point).slice(0, -1), 'rightShift', 'negate'));
    const condition = await calc.stack();
    check(condition.depth === depth + 2 && condition.formula === 'X=' + step.point &&
      (await calc.stack(2)).formula === expression, '极限求值前的两个对象不符');
    const menu = await calc.press('leftShift', 'four', 'down');
    check(selected(menu).text.includes('LIMITS & SERIES'), '未选中极限菜单');
    const limits = await calc.press('enter', 'down');
    check(selected(limits).text === '2.lim', '未选中 lim 命令');
    mainScreen(await calc.press('enter'));
  } else {
    // calc-08 的四参数顺序。X 键先写入编辑行，右移 TAN 提交变量并执行定积分。
    mainScreen(await calc.press(...numberKeys(step.lower), ...numberKeys(step.upper).slice(0, -1),
      'variable', 'leftShift', 'squareRoot'));
    const f = await calc.stack();
    check(f.depth === depth + 3 && f.formula === 'X^2' &&
      (await calc.stack(2)).text === step.upper && (await calc.stack(3)).text === step.lower, '积分参数不符');
    const edit = await calc.press('variable');
    check(/\nX\s*◄?\s*\nF1:/.test(edit.text), '未确认积分变量 X');
    mainScreen(await calc.press('rightShift', 'tangent'));
  }
  const result = await calc.stack();
  check(result.depth === depth + 1 && (result.text || result.formula), '未核实新增的计算结果');
  return result;
}
