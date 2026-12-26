import { isDeepStrictEqual } from 'node:util';
import { AuthorizationDenied } from '../authorization.js';
import type { InputGrant } from './source.js';

// Use only the controller's remaining grant. A model-provided step number cannot authorize printing.
// Number input from 1 in the local grant. Number multiple outputs from 1 in
// push order, independently of final levels.
export type ValueRef = { input: number } | { level: number }
  | { cmd: string; args: ValueRef[]; output?: number; generation?: number };

export type PrintGrant = { kind: 'object'; target: ValueRef }
  | { kind: 'stack'; levels: ValueRef[] } | { kind: 'screen'; identity: string };

export interface SequenceAuthority {
  // Use the request for display, revision binding, and resume only. Authorization checks consume the
  // structured grant below.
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
  // Check each copy against its approved dependency tree. Never substitute repeated prints or same-shaped
  // random objects for one another.
  if (!grants || !isDeepStrictEqual(grants[index], actual)) {
    throw new AuthorizationDenied('没有对应目标的打印许可，或打印次序、份数不符。');
  }
  if (grants.length > 1 && grants.some(p => p.kind !== 'object')) {
    throw new AuthorizationDenied('整栈和屏幕须分别获得明确许可。');
  }
}
