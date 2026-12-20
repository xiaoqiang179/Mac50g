import { parseDisplayHeader } from '../calculator-state.js';
import { numberKeys } from '../number-entry.js';
import { matrixEntryRows } from './matrix.js';
import { check, mainScreen, sameObject, type Calculator, type ObjectRead } from './observe.js';
import { matrixRows } from './request.js';

function identifiable(object: ObjectRead) {
  return object.available && (object.nibblesBase64 || (object.objectType && (object.formula ?? object.text)));
}

// 只重录已读回的值。先构造并检查全部批次，不能让后面的坏数据留下半个编辑行。
function entryBatches(saved: ObjectRead): string[][] {
  const value = saved.formula ?? saved.text;
  check(value, '没有完整的历史对象，无法重录');
  const integer = /^(?:0|-?[1-9]\d*)$/;
  if (saved.objectType === 'integer') {
    check(integer.test(value), '历史对象不是完整的十进制整数');
    return [numberKeys(value)];
  }
  check(saved.objectType === 'matrix', '该类型的历史对象不能安全重录');
  const rows = matrixRows(value);
  check(rows.length <= 10 && rows[0].length <= 10 && rows.every(row => row.every(n => integer.test(n))),
    '只能重录不超过 10×10 的完整整数矩阵');
  const keys = matrixEntryRows(rows);
  // 在行边界分批，保留同一编辑行。只有最后一批含 ENTER，避免重复提交。
  const batches: string[][] = [];
  for (let i = 0; i < keys.length; i += 3) batches.push(keys.slice(i, i + 3).flat());
  check(batches.every(batch => batch.length <= 256) && batches.flat().length <= 512, '矩阵重录超出按键上限');
  return batches;
}

export async function ensureObject(calc: Calculator, saved: ObjectRead, inPlace = false): Promise<ObjectRead> {
  const { display, status } = await calc.observe();
  const header = mainScreen(display, false);
  const depth = status.stackDepth;
  check(status.stackDepthValid !== false && depth !== undefined && Number.isSafeInteger(depth) && depth >= 0,
    '无法确认当前栈深度');
  check(identifiable(saved), '历史对象不完整');
  const before = depth ? await calc.stack() : undefined;
  if (before) {
    check(before.depth === depth && identifiable(before), '不能确认当前栈顶');
    if (sameObject(before, saved)) return before;
  }
  check(!inPlace, '当前栈顶与历史对象不同，不能原地操作');
  check(header.mode === 'RPN' && header.exact && header.base === 'DEC', '重录需要精确十进制 RPN 主栈');
  const batches = entryBatches(saved);
  for (const [i, keys] of batches.entries()) {
    await calc.pressEntry(keys);
    const next = await calc.observe();
    const last = i === batches.length - 1;
    check(next.status.stackDepthValid !== false && next.status.stackDepth === depth + Number(last),
      '重录过程中栈深度异常，停止输入');
    if (last) {
      mainScreen(next.display);
    } else {
      const { text, elements, height } = next.display;
      const mode = parseDisplayHeader(text);
      const editing = text.includes('◄') || elements?.some(e =>
        !e.key && e.x === 0 && e.height === 8 && e.y + 16 === height && !/^1:/.test(e.text));
      check(editing && mode.mode === 'RPN' && mode.base === 'DEC' && mode.exact &&
        !/Error:|\bPRG\b/.test(text) && !elements?.some(e => e.selected),
        '矩阵编辑现场异常，停止输入');
    }
  }
  const restored = await calc.stack();
  check(restored.depth === depth + 1 && sameObject(restored, saved), '重录结果与历史对象不同，停止执行');
  if (before) {
    const previous = await calc.stack(2);
    check(previous.depth === restored.depth && sameObject(previous, before), '未确认原栈顶得到保留');
  }
  return restored;
}
