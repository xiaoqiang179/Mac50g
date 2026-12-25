import { isDeepStrictEqual } from 'node:util';
import { AuthorizationDenied, denyClearStack } from '../authorization.js';
import { requestsClear } from '../clear-stack.js';
import { mayGenerate, needsSeparateAuthorization, negative, printOnly, printing, printScope, readOnly } from '../operation-scope.js';
import type { InputGrant } from './source.js';

// 一律由控制器从本次剩余许可提供，绝不接受模型指定的步骤编号作为打印授权。
// input 按本机授权表从 1 编号。多结果的 output 按压栈顺序从 1 编号，与最终层号无关。
export type ValueRef = { input: number } | { level: number }
  | { cmd: string; args: ValueRef[]; output?: number; generation?: number };

export type PrintGrant = { kind: 'object'; target: ValueRef }
  | { kind: 'stack'; levels: ValueRef[] } | { kind: 'screen'; identity: string };

export interface SequenceAuthority {
  intent: string;
  inputs: readonly InputGrant[];
  stack?: readonly { level: number; identity: string; access: 'read' | 'replace' }[];
  prints?: readonly PrintGrant[];
  generations?: readonly ('RANM' | 'RAND')[];
  maxKeys: number;
  maxDepth: number;
  maxElements: number;
}

export function checkIntent({ intent }: SequenceAuthority) {
  if (!intent.trim() || readOnly.test(intent)) throw new AuthorizationDenied('只读请求或空请求不能发键。');
  if (requestsClear(intent)) denyClearStack();
  if (needsSeparateAuthorization(intent)) throw new AuthorizationDenied('清栈、存储或删除操作不能随计算序列执行。');
}

export function checkGeneration(permit: SequenceAuthority, name: string, index: number) {
  if (permit.generations?.[index] !== name || !mayGenerate(permit.intent, name)) {
    throw new AuthorizationDenied('随机对象未获授权或已用完生成次数。');
  }
}

export function checkPrint(permit: SequenceAuthority, actual: PrintGrant, index: number) {
  const { intent, prints = [] } = permit;
  const scope = printScope(intent);
  // 一旦用户改意，控制器必须废弃整份旧许可，不能靠局部语句重建多目标授权。
  if (!printing.test(intent) || readOnly.test(intent) || !isDeepStrictEqual(prints[index], actual) ||
      /如果|若|等我|先确认|未经|[?？]|\b(?:if|unless)\b/i.test(intent)) {
    throw new AuthorizationDenied('没有对应目标的打印许可，或打印次序、份数不符。');
  }
  if (actual.kind !== 'object') {
    if (scope !== actual.kind || prints.length !== 1) throw new AuthorizationDenied('整栈和屏幕须分别获得明确许可。');
    return;
  }
  if (scope === 'stack' || scope === 'screen' ||
      (scope === 'top' && printOnly(intent) && !isDeepStrictEqual(actual.target, { level: 1 })) ||
      (scope === 'result' && !('cmd' in actual.target))) {
    throw new AuthorizationDenied('打印目标不在授权范围内。');
  }
  if (!scope && (negative.test(intent) || /不打|不印|勿印/.test(intent)) ||
      prints.length > 1 && (scope || prints.some(p => p.kind !== 'object'))) {
    throw new AuthorizationDenied('无法核实有序打印目标或份数。');
  }
}
