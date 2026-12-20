import { sameObject, type ObjectRead } from './planning/observe.js';

// 只记宿主读回的值，不保留工具参数、执行权限、模型文本或对设备的引用。
export interface ObjectOutput {
  action: string;
  output: ObjectRead;
}

export interface SavedObject extends ObjectOutput {
  id: number;
  turn: number;
  final: boolean;
}

const kinds = new Set(['integer', 'real', 'complex', 'string', 'algebraic', 'matrix', 'vector', 'list']);

function snapshot(o: ObjectRead): ObjectRead | undefined {
  const { available, depth, objectType, text, formula, nibblesBase64 } = o;
  const value = formula ?? text;
  if (available !== true || !Number.isSafeInteger(depth) || depth < 1 || !objectType || !kinds.has(objectType) ||
      typeof value !== 'string' || !value.trim() || value.length > 4096 ||
      (nibblesBase64 !== undefined && (!nibblesBase64 || nibblesBase64.length > 16384))) return;
  return { available, depth, objectType, text: formula ? undefined : text, formula, nibblesBase64 };
}

// 与会话同寿命。整轮淘汰，编号不复用，过期引用不能落到另一个同类型对象上。
export function createObjectMemory() {
  const turns: SavedObject[][] = [];
  let serial = 0;
  let turn = 0;

  function remember(outputs: readonly ObjectOutput[], top: ObjectRead) {
    const last = outputs.at(-1)?.output;
    if (last && (last.depth !== top.depth || !sameObject(last, top))) return;
    if (!snapshot(top)) return;
    const steps = outputs.length ? outputs.slice(-8) : [{ action: 'read_stack', output: top }];
    const saved: SavedObject[] = [];
    turn++;
    for (const [index, item] of steps.entries()) {
      const output = snapshot(item.output);
      if (!output) continue;
      saved.push({ id: ++serial, turn, action: item.action, final: index === steps.length - 1, output });
    }
    turns.push(saved);
    if (turns.length > 8) turns.shift();
  }

  return { remember, entries: () => structuredClone(turns.flat()) };
}

export function describeObject(item: SavedObject, full = false) {
  const { id, action, output } = item;
  const value = output.formula ?? output.text!;
  const preview = full || value.length <= 64 ? value : value.slice(0, 64) + '…';
  return '#' + id + ' · ' + action + ' · ' + output.objectType + '\n\n```\n' + preview + '\n```';
}
