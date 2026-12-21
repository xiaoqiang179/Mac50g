import type { Checkpoint } from './checkpoint.js';
import type { SavedObject } from './object-memory.js';
import { resolveObjectRequest, type ObjectRequest } from './object-request.js';
import { mayGenerate, negative, printScope, readOnly, splitPrint, withoutPaperDestination } from './operation-scope.js';
import { matrixRows, type Step } from './planning/request.js';

// 先确定输入、计算和要求输出的对象。打印只使用已绑定的值，不会产生新的计算结果。
type Input = SavedObject | Extract<Step, { action: 'RANM' | 'matrix' }> | { action: 'stack' };
type Calculation = Exclude<ObjectRequest['action'], 'PR1' | 'recall'>;
export type PrintTarget = 'input' | 'result';
export interface ObjectPlan {
  input: Input;
  calculation?: Calculation;
  operand?: string;
  inPlace?: boolean;
  preserve?: boolean;
  print?: readonly PrintTarget[];
}
type Clarification = { answer: string; needsSize?: boolean; canExplain?: boolean };
type Resolution = ObjectPlan | Clarification | undefined;

const sizePattern = /(\d+|[一二三四五六七八九十])\s*(?:[×x*乘]\s*(\d+|[一二三四五六七八九十])|行\s*(\d+|[一二三四五六七八九十])\s*列|阶)/i;
const digit = (s: string) => /^\d+$/.test(s) ? Number(s) : '零一二三四五六七八九十'.indexOf(s);

function dimensions(match: RegExpExecArray) {
  return { rows: digit(match[1]), cols: digit(match[2] ?? match[3] ?? match[1]) };
}

export function sizeReply(text: string) {
  const value = text.trim().replace(/[。！!.]+$/, '').replace(/^(?:就用|用|要|选|设为|来个)\s*/, '')
    .replace(/\s*(?:的(?:矩阵|方阵)?|矩阵|方阵)$/, '');
  const match = sizePattern.exec(value);
  if (match && match[0] === value) return dimensions(match);
  if (/^(?:\d+|[一二三四五六七八九十])$/.test(value)) return { rows: digit(value), cols: digit(value) };
}

const commands = {
  RANK: /秩|rank/i, DET: /行列式|det(?:erminant)?/i, TRN: /转置|trn|transpose/i,
};
const labels = { RANK: '求秩', DET: '求行列式', TRN: '转置' };
const uncertain = { answer: '请明确输入、计算步骤和要打印的对象。可以按顺序列出原对象和结果，每项一份。本次没有发键。' };

function targetRole(name: string, calculation: Calculation | undefined, matrix: boolean): PrintTarget | undefined {
  const noun = name.replace(/\s+/g, '').replace(/^(?:这个|这张|此|该|其|the|this)/i, '');
  if (/^(?:计算)?(?:结果|得数|答案|result|answer)$/i.test(noun)) return calculation ? 'result' : 'input';
  if (calculation === 'RANK' && /^(?:秩|rank)$/i.test(noun) ||
      calculation === 'DET' && /^(?:行列式|det|determinant)$/i.test(noun) ||
      calculation === 'TRN' && /^(?:转置结果|转置矩阵)$/i.test(noun)) return 'result';
  if (/^(?:原始?|original)(?:对象|值|object)$/i.test(noun)) return 'input';
  if (matrix && /^(?:原始?|original)(?:矩阵|方阵|数组|matrix|array)$/i.test(noun)) return 'input';
  if (!matrix && /^(?:原数|原数值|originalnumber)$/i.test(noun)) return 'input';
  if (matrix && calculation !== 'TRN' && /^(?:随机)?(?:整数)?(?:矩阵|方阵|数组|matrix|array)$/i.test(noun)) return 'input';
  if (!calculation && /^(?:对象|它|it|object)$/i.test(noun)) return 'input';
}

// 整个宾语列表必须能逐个匹配到本次计划的对象。别名落在同一角色时不能据此多印一份。
function printTargets(effect: string, calculation: Calculation | undefined, matrix: boolean) {
  const text = withoutPaperDestination(effect.trim().replace(/[。！!.]+$/, ''))
    .replace(/^(?:(?:计算|操作|求解|算)(?:完成|结束|完毕|完)?之?后\s*)?(?:再)?(?:请)?(?:只)?(?:分别)?(?:将|把)?\s*/, '')
    .replace(/(?:各)?(?:一份|一次|1份|1次)$/, '').trim();
  const verb = /^(?:打印|print)\s*(?:一份)?(.+?)$|^(.+?)(?:分别|都)?打印(?:出来|一下)?$/i.exec(text);
  if (!verb) return;
  const names = (verb[1] ?? verb[2]).split(/以及|和|与|及|、|\band\b/i);
  const selected: PrintTarget[] = [];
  for (const name of names) {
    const role = targetRole(name, calculation, matrix);
    if (!role || selected.includes(role)) return;
    selected.push(role);
  }
  return selected;
}

function savedPlan(request: ObjectRequest): ObjectPlan {
  const { action, target, operand, inPlace, preserve } = request;
  return { input: target, operand, inPlace, preserve,
    calculation: action === 'recall' || action === 'PR1' ? undefined : action,
    print: action === 'PR1' ? ['input'] : undefined };
}

// 只覆盖可以完整分解为一个来源、至多一次计算和明确输出列表的请求。
// 普通的完整计算计划仍交给已有规划器。未知文本不能被截掉后执行其余部分。
function matrixPlan(
  task: string, effect: string | undefined, supplied?: ReturnType<typeof sizeReply>,
): Resolution {
  const literal = /\[\[[^\n]+?\]\]/.exec(task)?.[0];
  const random = mayGenerate(task, 'RANM');
  const stack = /(?:当前)?栈顶(?:的)?(?:这个|这张)?(?:整数)?(?:矩阵|数组|方阵)?/.exec(task)?.[0];
  if (!random && !literal && !stack) return;
  if (!effect && !random) return;
  const size = random && sizePattern.exec(task);
  if (!effect && !supplied && size && !/阶|行.*列/.test(size[0]) && !/方阵|行列式\s*的?\s*(?:秩|rank)/i.test(task)) return;
  if (Number(random) + Number(!!literal) + Number(!!stack) !== 1 || task.includes('@')) return uncertain;
  let body = task.replace(/[。！!.]+$/, '');
  if (size) body = body.replace(size[0], '');
  if (literal || stack) body = body.replace((literal ?? stack)!, '@');
  body = body.replace(/\s+/g, '');
  const square = /方阵|随机(?:的)?行列式/.test(body);
  const determinant = /随机(?:的)?行列式/.test(body);
  // “随机行列式的秩”中源对象是方阵。只有在操作位置出现的“行列式”才执行 DET。
  if (random) body = body.replace(/随机(?:的)?(?:整数)?(?:矩阵|数组|方阵|行列式)|random(?:integer)?matrix/i, '@');
  if (!body.includes('@')) return;
  let calculation: keyof typeof commands | undefined;
  for (const [name, pattern] of Object.entries(commands)) {
    if (!pattern.test(body)) continue;
    if (calculation) return uncertain;
    calculation = name as keyof typeof commands;
    body = body.replace(pattern, '');
  }
  if (random && determinant && !calculation) calculation = 'DET';
  const preserve = /(?:保留|留着)(?:原)?(?:矩阵|数组|对象)/.test(body);
  const rest = body.replace(/(?:保留|留着)(?:原)?(?:矩阵|数组|对象)/, '')
    .replace(/请|麻烦|帮我|给我|在计算器上|一个|一张|一份|的|先|再|然后|并且|并|接着|[，,、]/g, '')
    .replace(/计算一下|计算|求出|求|算出|算|生成|创建|产生|新建|输入|录入|对|将|把|用|它|其|(?:此|该|这个)矩阵/g, '')
    .replace(/generate|create|calculate|compute|find|then|the|of|and|its|it|a/gi, '');
  if (rest !== '@') return effect || supplied ? uncertain : undefined;
  const print = effect ? printTargets(effect, calculation, true) : undefined;
  if (effect && !print) return uncertain;
  if (!random) {
    if (literal) {
      try {
        const rows = matrixRows(literal);
        if (rows.length > 10 || rows[0].length > 10 || literal.length > 200 ||
            calculation === 'DET' && rows.length !== rows[0].length) return uncertain;
      } catch { return uncertain }
    }
    return { input: literal ? { action: 'matrix', value: literal } : { action: 'stack' }, calculation, preserve, print };
  }
  const shape = supplied ?? (size ? dimensions(size) : undefined);
  const squareOnly = square || calculation === 'DET';
  if (!shape || shape.rows < 1 || shape.rows > 10 || shape.cols < 1 || shape.cols > 10 ||
      squareOnly && shape.rows !== shape.cols) {
    const ask = squareOnly ? '需要几阶随机方阵？请回复 1 到 10 阶，例如“3 阶”或“3×3”。' :
      '随机矩阵需要几行几列？请回复尺寸，例如“3×4”，行列数各限 1 到 10。';
    const action = calculation ? '并' + labels[calculation] : '';
    const output = !print ? '' : '，再把' + print.map(role => role === 'input' ? '原矩阵' : '计算结果').join('和') +
      (print.length > 1 ? '按顺序各打印一份' : '打印一份') + '到纸带上';
    return { needsSize: true, answer: ask + '\n\n收到尺寸后，我会生成一个随机整数矩阵' + action + output + '。本次没有发键。' };
  }
  return { input: { action: 'RANM', ...shape }, calculation, preserve, print };
}

// 先提取独立的尺寸声明，避免把后置参数当成打印宾语。只允许绑定单一的新建来源。
const sizeClause = new RegExp(
  '(?:^|[，,。；;\\n])\\s*(?:(?:矩阵|数组|方阵)(?:的)?(?:大小|尺寸|阶数)?|大小|尺寸|阶数)' +
  '\\s*(?:为|是|取|=|：|:)?\\s*(' + sizePattern.source + ')\\s*(?=[，,。；;！!.\\n]|$)', 'gi');

export function resolveObjectPlan(
  intent: string, entries?: () => SavedObject[], supplied?: ReturnType<typeof sizeReply>,
  operations?: Checkpoint['operations'],
): Resolution {
  if (!negative.test(intent) && !readOnly.test(intent) && !/不打|不印/.test(intent)) {
    const declarations = /随机|random/i.test(intent) ? [...intent.matchAll(sizeClause)] : [];
    const body = declarations.length ? intent.replace(sizeClause, '').replace(/^\s*[，,。；;\n]/, '') : intent;
    const pair = splitPrint(body);
    const task = pair?.task ?? body;
    const effect = pair?.effect;
    if (declarations.length && (declarations.length !== 1 || !mayGenerate(task, 'RANM') || sizePattern.test(task))) {
      return { answer: '请为要生成的矩阵指定一个明确的尺寸。本次没有发键。' };
    }
    const shape = supplied ?? (declarations.length ? sizeReply(declarations[0][1]) : undefined);
    const plan = matrixPlan(task, effect, shape);
    if (plan) return plan;
    if (effect) {
      const saved = resolveObjectRequest(task, entries, operations);
      if (saved && 'target' in saved) {
        const plan = savedPlan(saved);
        const print = printTargets(effect, plan.calculation, saved.target.output.objectType === 'matrix');
        if (!print || plan.print || plan.inPlace && print.includes('input')) return uncertain;
        return { ...plan, print };
      }
      if (saved || /矩阵|方阵|数组|行列式|随机|栈顶|#\d+|\[\[|matrix/i.test(task) && !printScope(intent)) return uncertain;
    }
  }
  if (supplied) return uncertain;
  const saved = resolveObjectRequest(intent, entries, operations);
  return saved && 'target' in saved ? savedPlan(saved) : saved;
}

// 只有本机上一轮确实询问过尺寸，且整句是尺寸时，才可补全原指令。新任务不继承先前权限。
export function resolveTurn(
  text: string, checkpoint?: Checkpoint, question?: string,
): { answer: string } | { intent: string; plan?: ObjectPlan; manualOnly?: string } {
  if (question && /^(?:取消|算了|不用了|停止|别算了|不打了|cancel)[。！!.]?$/i.test(text.trim())) {
    return { answer: '已取消上次请求。本次没有发键。' };
  }
  const shape = question ? sizeReply(text) : undefined;
  const intent = shape ? question! : text;
  const plan = resolveObjectPlan(intent, checkpoint?.objects, shape, checkpoint?.operations);
  if (plan && 'answer' in plan) {
    if (plan.canExplain) return { intent, manualOnly: plan.answer };
    if (plan.needsSize) checkpoint?.askSize(intent);
    return { answer: plan.answer };
  }
  return { intent: shape ? intent + '\n' + text : intent, plan };
}
