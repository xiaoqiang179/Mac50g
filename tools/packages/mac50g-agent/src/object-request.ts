import { describeObject, type SavedObject } from './object-memory.js';
import { negative, printScope, readOnly } from './operation-scope.js';
import type { Command } from './planning/request.js';

type Action = Command['action'] | 'recall' | 'show' | 'add' | 'subtract' | 'multiply' | 'divide' | 'square';
export interface ObjectRequest {
  target: SavedObject;
  action: Exclude<Action, 'show'>;
  operand?: string;
  inPlace: boolean;
  preserve: boolean;
}

// 独立解析来源和动作。只有整个指令都可解释时才生成一次本地操作，未匹配的尾句不交给模型补全。
const kinds = [
  [/矩阵|matrix/i, ['matrix']],
  [/数组|array/i, ['matrix', 'vector']],
  [/向量|vector/i, ['vector']],
  [/表达式|公式|expression|formula/i, ['algebraic']],
  [/字符串|string/i, ['string']],
  [/列表|list/i, ['list']],
  [/数字|数值|整数|个数|number|scalar/i, ['integer', 'real', 'complex']],
] as const;
const reference = new RegExp([
  /(?:对象|object)?\s*#\d+/.source,
  /(?:刚才|刚刚|上[轮次]|上一[轮个次]|之前|这次|这|那|原来|原始|原)(?:用来求秩的|求秩用的|生成的|算出的|求出的|用的|的)?/.source +
    /(?:这|那)?(?:个|份|组|条|道)?(?:随机)?(?:整数|原始|中间)?/.source +
    /(?:矩阵|数组|向量|表达式|公式|字符串|列表|数值|数字|整数|对象|结果|答案|得数|数(?!学))/.source,
  /它(?!们)/.source,
  /\bit\b/.source,
  /\b(?:this|that|previous|last|original|the)\s+(?:(?:original|previous|last|random)\s+)?/.source +
    /(?:matrix|array|vector|expression|formula|string|list|number|scalar|object|result|answer)\b/.source,
].join('|'), 'gi');
const compute = [
  [/^(?:(?:计算|求|算|计算一下)?@(?:的)?秩|@(?:求|计算)秩|(?:rank(?:of)?)@)$/i, 'RANK'],
  [/^(?:(?:计算|求|算)?@(?:的)?行列式|@(?:求|计算)行列式|(?:det(?:erminant)?(?:of)?)@)$/i, 'DET'],
  [/^(?:(?:计算|求|算)?@(?:的)?转置|@(?:做|求|进行)转置|(?:转置|trn|transpose)@)$/i, 'TRN'],
  [/^(?:@(?:的)?平方|square@)$/i, 'square'],
  [/^@(?:再)?(?:加上?|plus|\+)(-?\d{1,100})$/i, 'add'],
  [/^@(?:再)?(?:减去?|minus|-)(-?\d{1,100})$/i, 'subtract'],
  [/^@(?:再)?(?:乘以?|times|×|\*)(-?\d{1,100})$/i, 'multiply'],
  [/^@(?:再)?(?:除以?|÷|\/)(-?\d{1,100})$/i, 'divide'],
] as const;

function operation(text: string, intent: string): { action: Action; operand?: string } | undefined {
  if (/^(?:(?:只读|显示|列出|给我看看|看看?|查看|读出|show|display)@|@(?:是什么|是多少|的内容))[?？]?$/i.test(text)) {
    return { action: 'show' };
  }
  if (negative.test(text) || readOnly.test(intent)) return;
  if (/^(?:(?:打印|print|pr1)(?:一份)?@|@打印)(?:出来|一下)?(?:一份|一次|1份|1次)?$/i.test(text)) {
    const scope = printScope(intent);
    if (scope === 'object' || scope === 'result') return { action: 'PR1' };
  }
  if (/^(?:(?:调出|取回|恢复|还原|放回|recall|restore)@|@(?:放回|放到|放上)栈顶)$/i.test(text)) {
    return { action: 'recall' };
  }
  for (const [pattern, action] of compute) {
    const m = pattern.exec(text);
    if (m) return { action, operand: m[1] };
  }
}

function candidates(entries: SavedObject[], source: string, action: Action) {
  const id = /#(\d+)/.exec(source);
  if (id) return entries.filter(o => o.id === Number(id[1]));
  const kind = kinds.find(([pattern]) => pattern.test(source));
  const matrix = ['RANK', 'TRN', 'DET'].includes(action);
  const result = /结果|答案|得数|result|answer/i.test(source);
  let matches = entries.filter(o =>
    (!result || o.final) &&
    (!matrix || o.output.objectType === 'matrix') &&
    (!kind || kind[1].some(t => t === o.output.objectType)));
  // 无类型的“它”不跨过上一轮去猜。指定类型时取最近包含该类型的一轮。
  const turn = kind && !/上一?轮|这次/.test(source) ? matches.at(-1)?.turn : entries.at(-1)?.turn;
  matches = matches.filter(o => o.turn === turn);
  if (/原|original/i.test(source)) {
    // 例如多轮转置后仍能定位最初的矩阵。来源已淘汰时，不能改用当前值。
    let original = matches[0];
    while (original?.sourceId) {
      const parent = entries.find(o => o.id === original.sourceId && o.id < original.id);
      if (!parent) return [];
      if (kind && !kind[1].some(t => t === parent.output.objectType)) break;
      original = parent;
    }
    return original ? [original] : [];
  }
  if (/中间/.test(source)) return matches.filter(o => !o.final);
  return matches;
}

export function resolveObjectRequest(
  intent: string, entries?: () => SavedObject[],
): ObjectRequest | { answer: string } | undefined {
  // 明确指定当前现场、原题提供了一个新对象，或在同一句中新建再引用，都由普通计划处理。
  const main = intent.trim().replace(/[。！!.]+$/, '')
    .replace(/[,，]\s*(?:别印|不要打印|不打印)(?:整个栈|全栈|屏幕)$/, '');
  if (/栈顶这个|当前栈顶|\d\s*这个数|\[\[/.test(main)) return;
  // 带尺寸的新建请求可以在同一计划内用代词引用该步结果。条件式变量请求仍由原授权入口处理。
  if (/(?:生成|创建|generate|create).*\d+\s*[×x*]\s*\d+/i.test(main) ||
      /(?:存入|写入|保存为|store)\s*[a-z]\w*/i.test(main) && /如果|若|\bif\b/i.test(main)) return;
  const parts = [...main.matchAll(reference)];
  if (!parts.length) {
    if (printScope(intent) === 'object') return { answer: '请用 /objects 查看并指定要打印的对象编号。本次没有发键。' };
    return;
  }
  const source = parts[0][0];
  // 无会话调用方仍可按原约定直接对本机的当前结果执行 PR1。
  if (!entries && source === '这个结果' && printScope(intent) === 'result') return;
  const inPlace = /就地|原地|替换|in place/i.test(main);
  const preserve = /保留|留着|keep|preserve/i.test(main);
  const text = main.replace(reference, '@').replace(/\s+/g, '').replaceAll('−', '-')
    .replace(/^(?:请|麻烦|please)?(?:帮我|给我)?(?:现在)?(?:只|先)?(?:把|将|用|对)?/i, '')
    .replace(/[,，](?:就地替换|原地替换|替换@|(?:原)?(?:矩阵|数组|对象|结果)?也?留着|保留原(?:矩阵|对象|结果)|inplace)$/i, '');
  const op = operation(text, intent);
  if (!op || inPlace && preserve || main.includes('@') || (parts.length > 1 && !/[,，]替换这个数$/.test(main))) {
    return { answer: '请只指定一个对象和一个明确动作。可用 /objects 查看编号。本次没有发键。' };
  }
  const possible = candidates(entries?.() ?? [], source, op.action);
  if (possible.length !== 1) {
    const reason = possible.length ? '有多个符合的对象 ' + possible.map(o => '#' + o.id).join('、') :
      '当前会话中找不到已核实的对应对象';
    return { answer: reason + '。请用 /objects 查看并指定编号。本次没有发键，也没有重新生成。' };
  }
  const target = possible[0];
  const { action, operand } = op;
  if (action === 'show') return { answer: describeObject(target, true) };
  return { action, operand, target, inPlace, preserve };
}
