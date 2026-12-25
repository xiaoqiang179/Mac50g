import { sizePattern } from './planning/matrix-literal.js';
import type { Checkpoint } from './checkpoint.js';
import type { SavedObject } from './object-memory.js';
import { resolveObjectRequest, type ObjectRequest } from './object-request.js';
import { mayGenerate, negative, printScope, readOnly, splitPrint, withoutPaperDestination } from './operation-scope.js';
import type { Step } from './planning/request.js';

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
type Clarification = { answer: string; canExplain?: boolean };
type Resolution = ObjectPlan | Clarification | undefined;

const commands = {
  RANK: /秩|rank/i, DET: /行列式|det(?:erminant)?/i, TRN: /转置|trn|transpose/i,
};
const uncertain = { answer: '请明确输入、计算步骤和要打印的对象。可以按顺序列出原对象和结果，每项一份。本次没有发键。' };

function targetRole(name: string, calculation: Calculation | undefined, matrix: boolean): PrintTarget | undefined {
  const noun = name.replace(/\s+/g, '').replace(/^(?:这个|这张|此|该|其|the|this)/i, '');
  if (/^(?:计算)?(?:结果|得数|答案|result|answer)$/i.test(noun)) return calculation ? 'result' : 'input';
  // 修饰语仅对所属角色生效。具名的结果仍须对应实际命令，原对象不能因此变成结果。
  const operation = noun.replace(/的结果$/, '');
  if (calculation === 'RANK' && /^(?:秩|rank)$/i.test(operation) ||
      calculation === 'DET' && /^(?:行列式|det|determinant)$/i.test(operation) ||
      calculation === 'TRN' && /^(?:转置的?结果|转置矩阵)$/i.test(noun)) return 'result';
  const input = noun.replace(/本身$/, '');
  if (/^(?:原始?|original)(?:对象|值|object)$/i.test(input)) return 'input';
  if (matrix && /^(?:原始?|original)(?:矩阵|方阵|数组|matrix|array)$/i.test(input)) return 'input';
  if (!matrix && /^(?:原数|原数值|originalnumber)$/i.test(input)) return 'input';
  if (matrix && calculation !== 'TRN' && /^(?:随机)?(?:整数)?(?:矩阵|方阵|数组|matrix|array)$/i.test(input)) return 'input';
  if (!calculation && /^(?:对象|它|it|object)$/i.test(noun)) return 'input';
}

// 仅接受单独声明纸带去向的前缀。含宾语、份数或其他动作的分句必须保留，不能跳到最后一次打印。
function outputClause(effect: string) {
  const comma = effect.search(/[，,]/);
  if (comma < 0) return effect;
  const prefix = effect.slice(0, comma).trim();
  const verb = withoutPaperDestination(prefix).trim();
  if (verb === prefix || !/^(?:打印|print)$/i.test(verb)) return effect;
  const detail = effect.slice(comma + 1).trimStart();
  // 仅合并直接列宾语的说明，不把“再打印”等追加动作算作同一份。
  return /^(?:请|需要)?\s*(?:打印|print\b)/i.test(detail) ? detail : effect;
}

// 整个宾语列表必须能逐个匹配到本次计划的对象。别名落在同一角色时不能据此多印一份。
function printTargets(effect: string, calculation: Calculation | undefined, matrix: boolean, followup = false) {
  const text = withoutPaperDestination(effect.trim().replace(/[。！!.]+$/, ''))
    .replace(/^(?:(?:计算|操作|求解|算)(?:完成|结束|完毕|完)?之?后\s*)?(?:再)?(?:请)?(?:只)?(?:分别)?(?:将|把)?\s*/, '')
    .replace(/(?:各)?(?:一份|一次|1份|1次)$/, '').trim();
  const verb = /^(?:打印|print)\s*(?:一份)?(.+?)$|^(.+?)(?:分别|都)?打印(?:出来|一下)?$/i.exec(text);
  if (!verb) return;
  // 只在整轮回复都用于补充打印目标时允许逗号分隔。普通指令的逗号仍然划分动作。
  const names = (verb[1] ?? verb[2]).split(followup ? /以及|和|与|及|[、,，]|\band\b/i : /以及|和|与|及|、|\band\b/i);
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

// 现有栈对象的就地操作沿用独立的绑定路径。此处不识别新建任务或猜测尺寸。
function stackPlan(task: string, effect: string): Resolution {
  const stack = /(?:当前)?栈顶(?:的)?(?:这个|这张)?(?:整数)?(?:矩阵|数组|方阵)?/.exec(task)?.[0];
  if (!stack) return;
  if (task.includes('@') || task.includes('[[') || mayGenerate(task, 'RANM')) return uncertain;
  let body = task.replace(stack, '@').replace(/\s+/g, '');
  let calculation: keyof typeof commands | undefined;
  for (const [name, pattern] of Object.entries(commands)) {
    if (!pattern.test(body)) continue;
    if (calculation) return uncertain;
    calculation = name as keyof typeof commands;
    body = body.replace(pattern, '');
  }
  const preserve = /(?:保留|留着)(?:原)?(?:矩阵|数组|对象)/.test(body);
  const rest = body.replace(/(?:保留|留着)(?:原)?(?:矩阵|数组|对象)/, '')
    .replace(/请|麻烦|帮我|给我|在计算器上|一个|一张|一份|的|先|再|然后|并且|并|接着|[，,、]/g, '')
    .replace(/计算一下|计算|求出|求|算出|算|生成|创建|产生|新建|输入|录入|对|将|把|用|它|其|(?:此|该|这个)矩阵/g, '')
    .replace(/generate|create|calculate|compute|find|then|the|of|and|its|it|a/gi, '');
  const print = printTargets(effect, calculation, true);
  if (rest !== '@' || !print) return uncertain;
  return { input: { action: 'stack' }, calculation, preserve, print };
}

// 只从输出授权中去除独立尺寸声明。它仍留在完整原文中，由槽位核验负责确认。
const sizeClause = new RegExp(
  '(?:^|[，,。；;\\n])\\s*(?:(?:矩阵|数组|方阵)(?:的)?(?:大小|尺寸|阶数)?|大小|尺寸|阶数)' +
  '\\s*(?:为|是|取|=|：|:)?\\s*(' + sizePattern.source + ')\\s*(?=[，,。；;！!.\\n]|$)', 'gi');

// 只有原来未指定任何宾语的一次打印才允许补授权。不得重写已有对象、范围、份数或限制。
export function openPrintTarget(original: string) {
  const pair = splitPrint(original);
  return !!pair && !negative.test(original) && !readOnly.test(original) &&
    /^(?:打印(?:出来|一下)?|print)$/i.test(withoutPaperDestination(pair.effect.replace(/[。！!.]+$/, '')).trim());
}

export function outputAuthority(original: string, calculation?: Calculation, clarification?: string) {
  if (negative.test(original) || readOnly.test(original) || /不打|不印/.test(original)) return;
  const pair = splitPrint(original.replace(sizeClause, ''));
  if (!pair) return;
  if (clarification !== undefined && (!openPrintTarget(original) ||
      negative.test(clarification) || readOnly.test(clarification))) return;
  const effect = outputClause(clarification ?? pair.effect).replace(/^需要\s*(?=打印)/, '');
  const print = printTargets(effect, calculation, true, clarification !== undefined);
  if (print) return { task: pair.task, print, preserve: /(?:保留|留着)(?:原)?(?:矩阵|数组|对象)/.test(pair.task) };
}

export function resolveObjectPlan(
  intent: string, entries?: () => SavedObject[], operations?: Checkpoint['operations'],
): Resolution {
  if (mayGenerate(intent, 'RANM') || intent.includes('[[')) return;
  if (!negative.test(intent) && !readOnly.test(intent) && !/不打|不印/.test(intent)) {
    const pair = splitPrint(intent);
    if (pair) {
      const { task, effect } = pair;
      const stack = stackPlan(task, effect);
      if (stack) return stack;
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
  const saved = resolveObjectRequest(intent, entries, operations);
  return saved && 'target' in saved ? savedPlan(saved) : saved;
}

// 只在本机确定已有对象的身份。新建任务所需的参数交给模型和候选定义。
export function resolveTurn(
  intent: string, checkpoint?: Checkpoint,
): { answer: string } | { intent: string; plan?: ObjectPlan; manualOnly?: string } {
  const plan = resolveObjectPlan(intent, checkpoint?.objects, checkpoint?.operations);
  if (plan && 'answer' in plan) {
    if (plan.canExplain) return { intent, manualOnly: plan.answer };
    return { answer: plan.answer };
  }
  return { intent, plan };
}
