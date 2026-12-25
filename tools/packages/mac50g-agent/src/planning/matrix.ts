import { RPL_PROLOG, RPL_ROM_CONSTANTS } from '@mac50g/shared';
import { numberKeys } from '../number-entry.js';
import { matchesPrintedObject } from './paper.js';
import { check, mainScreen, sameObject, type Calculator, type ObjectRead } from './observe.js';
import { matrixRows, type Command, type Step } from './request.js';

function matrix(object: ObjectRead) {
  const text = object.formula ?? object.text;
  check(object.objectType === 'matrix' && text, '矩阵不完整或类型错误');
  return matrixRows(text);
}

// 列表既可包含精确整数对象，也可引用 ROM 的小整数常量。只接受两个预期值和列表终止符。
function dimensions(list: ObjectRead, rows: number, cols: number) {
  if (!list.nibblesBase64) return (list.formula ?? list.text) === `{${rows} ${cols}}`;
  const data = Buffer.from(list.nibblesBase64, 'base64');
  if (data.some(n => n > 15)) return false;
  let offset = 0;
  function word() {
    let value = 0;
    for (let n = 0; n < 5; n++) value += data[offset++] * 16 ** n;
    return value;
  }
  function matches(value: number) {
    const type = word();
    if (type !== RPL_PROLOG.DOINT) return RPL_ROM_CONSTANTS[type] === String(value);
    const digits = [...String(value)].reverse();
    return word() === digits.length + 6 && digits.every(digit => data[offset++] === Number(digit)) &&
      data[offset++] === 0;
  }
  return word() === RPL_PROLOG.DOLIST && matches(rows) && matches(cols) &&
    word() === RPL_PROLOG.SEMI && offset === data.length;
}

export async function createMatrix(
  calc: Calculator, step: Extract<Step, { action: 'matrix' | 'RANM' }>, depth: number,
) {
  if (step.action === 'RANM') {
    const { rows, cols } = step;
    mainScreen(await calc.rpn(`{${rows} ${cols}}`));
    const list = await calc.stack();
    check(list.depth === depth + 1 && dimensions(list, rows, cols), '未确认本次的尺寸列表，未生成矩阵');
    mainScreen(await calc.rpn('RANM'));
    return randomMatrix(await calc.stack(), rows, cols, depth + 1);
  }

  const expected = matrixRows(step.value);
  mainScreen(await calc.press(...matrixEntryRows(expected).flat()));
  const result = await calc.stack();
  check(result.depth === depth + 1 && JSON.stringify(matrix(result)) === JSON.stringify(expected),
    '录入的矩阵与原题不符');
  return result;
}

export function matrixEntryRows(
  rows: string[][], cellKeys = (value: string) => numberKeys(value).slice(0, -1),
): string[][] {
  return rows.map((row, i) => {
    const keys = i ? ['right'] : ['leftShift', 'multiply'];
    keys.push('leftShift', 'multiply');
    for (const [j, value] of row.entries()) {
      if (j) keys.push('space');
      // 单元格仅移动编辑光标。整张矩阵最后才能确认，不能逐项入栈。
      keys.push(...cellKeys(value));
    }
    if (i === rows.length - 1) keys.push('enter');
    return keys;
  });
}

function randomMatrix(result: ObjectRead, rows: number, cols: number, depth: number) {
  const actual = matrix(result);
  check(result.depth === depth && actual.length === rows &&
    actual.every(row => row.length === cols && row.every(n => /^-?\d$/.test(n))),
    '随机矩阵的维度或元素不符，停止后续命令');
  return result;
}

// 仅在已核实尺寸列表且提交了 RANM 后调用。两次空闲观测必须指向同一个完整对象。
export async function recoverMatrix(
  calc: Calculator, step: Extract<Step, { action: 'RANM' }>, depth: number,
) {
  const first = randomMatrix(await calc.stack(), step.rows, step.cols, depth);
  const { display, status } = await calc.observe();
  mainScreen(display);
  const second = await calc.stack();
  check(status.stackDepth === depth && second.depth === depth && sameObject(first, second),
    '两次观测没有指向同一个矩阵');
  return second;
}

export async function applyCommand(
  calc: Calculator, step: Command, previous: ObjectRead | undefined, preserve: boolean,
) {
  const input = await calc.stack();
  if (previous || step.source === 'previous') {
    check(previous && previous.depth === input.depth && sameObject(input, previous), '栈顶与上一步输出不同，停止执行');
  }
  if (step.action === 'PR1') {
    const before = await calc.paper();
    mainScreen(await calc.rpn('PR1'), false);
    const after = await calc.paper();
    const result = await calc.stack();
    check(sameObject(result, input) && result.depth === input.depth, '打印前后栈不一致');
    check(matchesPrintedObject(before, after, input), '未核对到一份对应的新增纸带，不再打印');
    return result;
  }

  const rows = matrix(input);
  const height = rows.length;
  const width = rows[0].length;
  if (step.action === 'DET') check(height === width, '行列式要求方阵');
  if (preserve) {
    mainScreen(await calc.press('enter'));
    const duplicate = await calc.stack();
    check(duplicate.depth === input.depth + 1 && sameObject(input, duplicate), '未确认矩阵副本');
  }

  mainScreen(await calc.rpn(step.action));
  const result = await calc.stack();
  check(result.depth === input.depth + Number(preserve), '命令前后栈深度异常');
  if (preserve) check(sameObject(input, await calc.stack(2)), '未确认保留原矩阵');
  if (step.action === 'TRN') {
    const output = matrix(result);
    check(output.length === width && output[0].length === height &&
      rows.every((row, i) => row.every((n, j) => n === output[j][i])), '转置后各项不对应');
  } else {
    check(result.objectType === 'integer' && /^-?\d+$/.test(result.text ?? ''), '没有读到精确整数');
    if (step.action === 'RANK') {
      const rank = Number(result.text);
      check(rank >= 0 && rank <= Math.min(height, width), '秩超出矩阵维度');
    }
  }
  return result;
}
