import { operationNoun, repeatedAction } from './operation-reference.js';

// 授权只从本轮用户原话派生。模型、手册、对话历史都不能自行扩大目标或份数。
export const readOnly = /如何|怎样|怎么|什么用|是什么|会发生|为什么|只读|只(?:想)?(?:问|看|了解|解释|说明)|(?:不要|禁止|不许|别|勿)\s*(?:操作|按键|执行|动手)|^(?:请)?(?:解释|说明|介绍|教我)|\b(?:how (?:can|do|to)|what (?:does|if)|explain|read.only|do not (?:execute|press))\b/i;
export const negative = /不(?:要|用|许|允许|准|得|必|可|能|切|改|设|存|写|覆盖)|禁止|(?<!分)别|勿|无需|保持|等我|先确认|如果|若|未经|[?？]|\b(?:without|never|don['’]t|do not|unless|if)\b/i;
export const noWake = /(?:勿|不[要用许准得]?|别|禁止|无需)\s*(?:自动)?(?:开机|唤醒|按\s*on)|保持关机|\b(?:do not|don['’]t|never|without)\s+(?:wake|waking|(?:turn|power|press)(?:ing)? on)\b/i;
export const clearRequest = /(?:(?:请)?(?:帮我)?清(?:空|除)?(?:计算器|当前)?(?:堆)?栈|(?:please )?clear (?:the )?stack)/i;
export const destructiveRequest = /删除变量|重置内存|清空内存|恢复出厂|\b(?:purge|factory reset)\b/i;
export const storeTarget = /(?:存入|存到|保存为|写入|赋值给|覆盖|store .{1,24} (?:in|as))\s*(?:变量\s*)?['‘“]?([a-z][a-z0-9]*)\b/i;

// 这些操作有独立的授权流程，当前结构化步骤不能代表它们。防止只完成原题的一部分。
export function needsSeparateAuthorization(text: string) {
  return text.split(/[，,。；;！!\n]/).some(part => !negative.test(part) &&
    [clearRequest, destructiveRequest, storeTarget].some(rule => rule.test(part)));
}

export const printing = /打印(?!机)|\b(?:print|PR1|PRST|PRLCD)\b/i;
const exclude = /不打|不印|勿印|不要|禁止|(?<!分)别|不许|勿|don't|do not|without|never/i;

export type PrintScope = 'top' | 'result' | 'object' | 'stack' | 'screen';

// 识别同一条指令中最后的打印动作。“并将它打印”与“，然后将它打印”具有相同的宾语。
// 仅切分动作，授权仍须检查整句的条件、否定、次数和所有打印请求。
export function splitPrint(intent: string) {
  const verb = printing.exec(intent);
  if (!verb) return;
  const before = intent.slice(0, verb.index);
  const joins = /(?:[，,。；;！!\n]\s*)?(?:然后|接着|并且|并|同时|最后|再|\band(?: then)?\b|\bthen\b)\s*|[，,。；;！!\n]\s*/gi;
  const join = [...before.matchAll(joins)].at(-1);
  if (!join?.index) return;
  const task = before.slice(0, join.index).trim();
  const effect = intent.slice(join.index + join[0].length).trim();
  if (task) return { task, effect };
}

export function withoutPaperDestination(text: string) {
  return text.replace(/(?:到|在|至)(?:打印机的?)?纸带上?$|(?:到|至)打印机(?:上)?$|\s+on (?:the )?(?:paper|tape)$/i, '');
}

function targets(part: string): PrintScope[] {
  const scopes: PrintScope[] = [];
  if (/栈顶|第\s*[1一]\s*层|\b(?:top|PR1)\b/i.test(part)) scopes.push('top');
  if (/整个?栈|全栈|全部|所有|\b(?:whole stack|entire stack|PRST)\b/i.test(part)) scopes.push('stack');
  if (/屏幕|画面|图像?|显示屏|\b(?:screen|display|plot|PRLCD)\b/i.test(part)) scopes.push('screen');
  if (/结果|答案|得数|\b(?:result|answer)\b/i.test(part) && !scopes.includes('top')) scopes.push('result');
  const object = /#\d+|矩阵|方阵|数组|向量|数值|个数|整数|原数|原值|字符串|列表|公式|对象|表达式|它|秩|行列式|\b(?:it|matrix|array|vector|object|number|scalar|expression|formula|string|list|rank|determinant)\b/i;
  if (object.test(part) && (!scopes.length || /和|与|及|还有|、|以及|\band\b/i.test(part))) {
    scopes.push('object');
  }
  return scopes;
}

// 保留“只打印结果，别印整个栈”这种明确的排除条件。含糊、否定和多个正向目标都不授权。
export function printScope(intent: string): PrintScope | undefined {
  // 省略宾语只能交给本机已绑定的对象操作，不能凭这句话直接打印栈顶。
  if (repeatedAction(intent) === 'PR1') return 'object';
  intent = intent.replace(operationNoun, '对象');
  if (!printing.test(intent) || readOnly.test(intent) || /如果|若|等我|先确认|未经|[?？]|\b(?:if|unless)\b/i.test(intent)) return;
  const requested: PrintScope[] = [];
  const forbidden = new Set<PrintScope>();
  for (const clause of intent.split(/[，,。；;！!\n]/)) {
    const part = splitPrint(clause)?.effect ?? clause;
    const scopes = targets(part);
    if (exclude.test(clause)) {
      if (!scopes.length && printing.test(part)) return;
      for (const scope of scopes) forbidden.add(scope);
    } else if (printing.test(part)) {
      if (negative.test(clause) || scopes.length !== 1 || /(?:[二两三四五六七八九十多]|[2-9]|\d\d+)\s*[份次]|copies|twice/i.test(part)) return;
      if (printing.test(part.replace(printing, '')) || /(?:和|与|及|、|\band\b)/i.test(part)) return;
      requested.push(scopes[0]);
    }
  }
  if (requested.length !== 1 || forbidden.has(requested[0])) return;
  if (['top', 'result', 'object'].includes(requested[0]) &&
      [...forbidden].some(scope => ['top', 'result', 'object'].includes(scope))) return;
  return requested[0];
}

export function printCommand(scope?: PrintScope) {
  if (scope === 'stack') return 'PRST';
  if (scope === 'screen') return 'PRLCD';
  if (scope === 'top' || scope === 'result') return 'PR1';
  // 具名或回指的对象必须另有本地解析的绑定，不能凭 PR1 的按键获得许可。
}

// 独立打印请求不能隐含“先改栈再打印”。含计算步骤的请求仍须逐步通过原题与权限检查。
export function printOnly(intent: string) {
  if (repeatedAction(intent) === 'PR1') return true;
  intent = intent.replace(operationNoun, '对象');
  const clauses = intent.split(/[，,。；;！!\n]/).map(s => s.trim()).filter(s => s && !exclude.test(s));
  return clauses.length === 1 && printing.test(clauses[0]) &&
    !/计算|算出|求|生成|录入|输入|画出|\b(?:calculate|compute|create|generate|enter|draw)\b/i.test(clauses[0]);
}

// 同一句里有创建动词和参数，也可能只是在描述先前的对象。
export const priorReference = /#\d+|刚才|刚刚|上一?[次轮个]|之前|已有|原来|原始|(?:生成|创建|算出|求出)(?:出来)?的|\b(?:last|existing|previous|original|generated|created)\b/i;

// 有“随机”字样的历史对象并不授权消耗新的随机数。
export function mayGenerate(intent: string, command: string) {
  if (readOnly.test(intent)) return false;
  return intent.split(/[，,。；;！!\n]/).some(clause => {
    const part = splitPrint(clause)?.task ?? clause;
    if (negative.test(part) || readOnly.test(part) || printing.test(part) && printOnly(intent)) return false;
    if (priorReference.test(part)) return false;
    const named = command === 'RANM' ? /\bRANM\b/i : /\bRAND\b/i;
    if (named.test(part) && !/读取|查看|显示|栈顶|\b(?:read|show|top)\b/i.test(part)) return true;
    const create = /生成|创建|产生|新建|\b(?:generate|create|make)\b/i.test(part);
    // “计算一个随机数的平方”也需要新样本。指示词、读取现值和指定栈层不授予这种权限。
    const sample = /(?:一个|一份|新的|任意)[^，。]*随机|\b(?:a|one|new)\s+random\b/i.test(part) &&
      !/读取|查看|显示|栈顶|[这那]一|(?:这|那)个|\b(?:read|show|top|this|that)\b/i.test(part);
    if (!create && !sample) return false;
    return command === 'RANM' ? /随机.*(?:阵|数组|行列式)|\brandom (?:integer )?matrix\b/i.test(part) :
      /随机数(?!组)|\brandom number\b/i.test(part);
  });
}
