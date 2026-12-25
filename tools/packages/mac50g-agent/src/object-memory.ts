import { sameObject, type ObjectRead } from './planning/observe.js';

// 只记宿主读回的值，不保留工具参数、执行权限、模型文本或对设备的引用。
export interface ObjectOutput {
  action: string;
  output: ObjectRead;
  /** 仅保存来源编号，淘汰时不能靠对象间的引用保留旧数据。 */
  sourceId?: number;
  fromPrevious?: boolean;
}

export interface SavedObject extends ObjectOutput {
  id: number;
  turn: number;
  final: boolean;
}

// 操作只引用对象编号。计算产生新对象，打印等操作只消费目标，不覆盖计算结果。
export interface VerifiedOperation {
  action: string;
  inputId?: number;
  resultId?: number;
}

// 目标可以来自更早的会话对象，也可以来自本轮某个输出。提交时按编号和实际读回双重核对。
export interface ObjectUse {
  action: string;
  target: { id: number } | { index: number };
  observed: ObjectRead;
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

  function remember(outputs: readonly ObjectOutput[], top: ObjectRead, uses: readonly ObjectUse[] = []): VerifiedOperation[] {
    const last = outputs.at(-1)?.output;
    if (last && (last.depth !== top.depth || !sameObject(last, top))) return [];
    if (!snapshot(top)) return [];
    const steps = outputs.length || uses.length ? outputs : [{ action: 'read_stack', output: top }];
    const saved: SavedObject[] = [];
    const byIndex = new Map<number, SavedObject>();
    const operations: VerifiedOperation[] = [];
    if (steps.length) turn++;
    for (let index = Math.max(0, steps.length - 8); index < steps.length; index++) {
      const item = steps[index];
      const output = snapshot(item.output);
      if (!output) continue;
      const sourceId = item.fromPrevious ? byIndex.get(index - 1)?.id : item.sourceId;
      const record = { id: ++serial, turn, action: item.action, final: index === steps.length - 1, output, sourceId };
      saved.push(record);
      byIndex.set(index, record);
      operations.push({ action: item.action, inputId: sourceId, resultId: record.id });
    }
    if (saved.length) turns.push(saved);
    if (turns.length > 8) turns.shift();
    // 同组目标要么全部可追溯，要么全部不可引用。只留其中一个会让下一轮误以为目标唯一。
    const verified: VerifiedOperation[] = [];
    for (const use of uses) {
      const ref = use.target;
      const object = 'id' in ref ? turns.flat().find(o => o.id === ref.id) : byIndex.get(ref.index);
      if (!object || !sameObject(object.output, use.observed)) return operations;
      verified.push({ action: use.action, inputId: object.id });
    }
    return [...operations, ...verified];
  }

  return { remember, entries: () => structuredClone(turns.flat()) };
}

export function describeObject(item: SavedObject, full = false) {
  const { id, action, output, sourceId } = item;
  const value = output.formula ?? output.text!;
  const preview = full || value.length <= 64 ? value : value.slice(0, 64) + '…';
  const link = sourceId ? ' ← #' + sourceId : '';
  return '#' + id + link + ' · ' + action + ' · ' + output.objectType + '\n\n```\n' + preview + '\n```';
}

export interface SequenceRecord {
  trial: import('./sequence/dialogue.js').SequenceTrial;
  initial: import('./sequence/readback.js').SequenceObservation;
  progress: import('./sequence/ledger.js').SequenceProgress;
  verified: boolean;
}

// 每个对话只保留最近一次设备任务。回执的对象身份、原始纸卷与许可永不导出到客户端。
export function createSequenceMemory() {
  let saved: SequenceRecord | undefined;
  let epoch = 0;
  return {
    enter() {
      // 必须早于检索和第一次 await。另一轮开始后，迟到的模型响应不能再写入或更新进度。
      const turn = ++epoch;
      return () => turn === epoch;
    },
    discard() { saved = undefined; },
    cancel() { epoch++; saved = undefined; },
    save(record: SequenceRecord) {
      saved = structuredClone(record);
    },
    latest: () => saved && structuredClone(saved),
    verify(revision: string) {
      if (saved?.trial.revision === revision && !saved.progress.blocked) saved.verified = true;
    },
  };
}
