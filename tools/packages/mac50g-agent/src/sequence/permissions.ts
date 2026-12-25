import { isDeepStrictEqual } from 'node:util';
import { AuthorizationDenied } from '../authorization.js';
import type { InputGrant } from './source.js';

// 一律由控制器从本次剩余许可提供，绝不接受模型指定的步骤编号作为打印授权。
// input 按本机授权表从 1 编号。多结果的 output 按压栈顺序从 1 编号，与最终层号无关。
export type ValueRef = { input: number } | { level: number }
  | { cmd: string; args: ValueRef[]; output?: number; generation?: number };

export type PrintGrant = { kind: 'object'; target: ValueRef }
  | { kind: 'stack'; levels: ValueRef[] } | { kind: 'screen'; identity: string };

export interface SequenceAuthority {
  // 仅用于展示原题、绑定版本和恢复待办。授权检查只接收下方的结构化许可。
  intent: string;
  inputs: readonly InputGrant[];
  stack?: readonly { level: number; identity: string; access: 'read' | 'replace' }[];
  prints?: readonly PrintGrant[];
  generations?: readonly ('RANM' | 'RAND')[];
  maxKeys: number;
  maxDepth: number;
  maxElements: number;
}

export function checkGeneration(grants: SequenceAuthority['generations'], name: string, index: number) {
  if (grants?.[index] !== name) {
    throw new AuthorizationDenied('随机对象未获授权或已用完生成次数。');
  }
}

export function checkPrint(grants: SequenceAuthority['prints'], actual: PrintGrant, index: number) {
  // 逐份比对已批准的依赖树，重复打印和同形状的不同随机对象不能互相抵扣。
  if (!grants || !isDeepStrictEqual(grants[index], actual)) {
    throw new AuthorizationDenied('没有对应目标的打印许可，或打印次序、份数不符。');
  }
  if (grants.length > 1 && grants.some(p => p.kind !== 'object')) {
    throw new AuthorizationDenied('整栈和屏幕须分别获得明确许可。');
  }
}
