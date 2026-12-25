import { AuthorizationDenied } from '../authorization.js';
import { parseDisplayHeader } from '../calculator-state.js';
import { printOnly } from '../operation-scope.js';
import { compileSequence, type CompiledStep } from './compile.js';
import { checkSize, computeFacts, type MathState, type ValueFacts } from './effects.js';
import { encodeObject } from './object.js';
import { checkGeneration, checkIntent, checkPrint, type PrintGrant, type SequenceAuthority, type ValueRef } from './permissions.js';
import { sequenceStackSchema, type SequenceReply, type SequenceStack } from './result.js';
import { rejected } from './validation.js';
import { pendingEntry } from './entry.js';

export interface SequenceScene {
  model: string;
  rom: string;
  header: string;
  // 宿主确认稳定的主栈、空命令行、标准键盘映射、无按住键、修饰键、编辑器或弹窗。
  ready: boolean;
  stack: SequenceStack;
  identities?: readonly string[]; // 栈顶起的原始对象标识，只用于核对旧对象授权。
  screenIdentity?: string;
  cas?: MathState['cas'];
}

// 关机只知道需要保护的层数，不能用历史屏幕或假定的设置签发可执行键序。
export type ReviewScene = SequenceScene | { shutdown: true; depth: number };

interface Slot {
  ref: ValueRef;
  facts: ValueFacts;
  old?: number;
  replaces?: number[];
  nodes?: number;
}

interface PreparedStep extends CompiledStep {
  entry?: NonNullable<ReturnType<typeof pendingEntry>>;
  // 这是待核验的对象依赖与栈顺序，不包含预测数值，也不能作为设备的读回返回。
  expected: ValueRef[];
  checks: Pick<ValueFacts, 'kind' | 'shape'>[];
  print?: PrintGrant;
  generation?: number;
}

export interface PreparedSequence {
  steps: PreparedStep[];
  keyCount: number;
  baseline: Pick<SequenceScene, 'header' | 'stack' | 'identities' | 'screenIdentity'>;
}

function initial(scene: ReviewScene, permit: SequenceAuthority): Slot[] {
  if ('shutdown' in scene) {
    if (permit.stack?.length || !Number.isSafeInteger(scene.depth) || scene.depth < 0 || scene.depth > permit.maxDepth) {
      throw new AuthorizationDenied('关机时无法核实旧栈的访问权限。');
    }
    return Array.from({ length: scene.depth }, (_, i) => ({
      old: scene.depth - i, ref: { level: scene.depth - i }, facts: { kind: 'unknown' },
    }));
  }
  const parsed = sequenceStackSchema.safeParse(scene.stack);
  if (!parsed.success || parsed.data.depth > permit.maxDepth) throw Error('起始栈不完整或超过读回预算');
  const grants = permit.stack ?? [];
  if (new Set(grants.map(g => g.level)).size !== grants.length ||
      grants.some(g => !Number.isSafeInteger(g.level) || g.level < 1 || g.level > parsed.data.depth ||
        !g.identity || scene.identities?.[g.level - 1] !== g.identity)) {
    throw new AuthorizationDenied('已授权的旧栈对象缺失或发生变化。');
  }
  return parsed.data.levels.map(({ level, type, value }): Slot => {
    const ref = { level };
    // 未授权的栈底可原封不动地留在栈上，绝不能把它当作模型缺少的操作数。
    if (!grants.some(g => g.level === level)) return { ref, old: level, facts: { kind: 'unknown' } };
    if (value === null) throw Error('无法核对指定旧对象的类型');
    const facts = encodeObject(value);
    if (facts.kind !== type) throw Error('被引用对象的类别与内容不一致');
    checkSize(facts, permit.maxElements);
    return { ref, old: level, facts };
  }).reverse();
}

function trace(permit: SequenceAuthority, state: MathState, stack: Slot[], screenIdentity?: string, draft?: PrintGrant[]) {
  const access = new Map(permit.stack?.map(g => [g.level, g.access]));
  const copy = ({ ref, facts, nodes, replaces }: Slot): Slot => ({ ref, facts, nodes, replaces });
  const onlyPrint = printOnly(permit.intent);
  let prints = 0, generations = 0;
  return (step: CompiledStep): PreparedStep => {
    const prepared: PreparedStep = { ...step, expected: [], checks: [] };
    for (const action of step.actions) {
      if (action.type === 'push') {
        if (onlyPrint) throw new AuthorizationDenied('单独打印不能录入新对象。');
        checkSize(action.object, permit.maxElements);
        stack.push({ ref: { input: action.index + 1 }, facts: action.object });
      } else {
        const { command } = action;
        const { effect, inputs, outputs, name } = command;
        const printing = effect === 'print' || effect === 'printStack' || effect === 'printScreen';
        const random = name === 'RANM' || name === 'RAND';
        if (onlyPrint && !printing) throw new AuthorizationDenied('单独打印不能先改栈。');
        // 一步内只读回一次。若同一步夹带其他动作，无法在副作用发生时核实目标或判断重试范围。
        if ((printing || random) && (step.actions.length !== 1 || step.keys.at(-1) !== command.keys.at(-1))) {
          throw new AuthorizationDenied('打印或随机生成必须单独成步。');
        }
        const start = stack.length - inputs;
        if (start < 0) throw Error('栈中没有足够的操作数');
        const args = stack.slice(start);
        // PRST 虽不消耗操作数，但它会披露每一层，须逐一核对旧对象的读取许可和身份。
        for (const item of effect === 'printStack' ? stack : args) {
          if (!item.old) continue;
          const grant = access.get(item.old);
          if (!grant || effect === 'drop' || effect === 'drop2' || effect === 'compute' && grant !== 'replace') {
            throw new AuthorizationDenied('操作会使用、丢弃或替换未获许可的旧栈对象。');
          }
        }
        const [a, b, c] = args;
        const before = stack.length;
        switch (effect) {
          case 'dup': stack.push(copy(a)); break;
          case 'dup2': stack.push(copy(a), copy(b)); break;
          case 'over': stack.push(copy(a)); break;
          case 'swap': stack.splice(start, 2, b, a); break;
          case 'rot': stack.splice(start, 3, b, c, a); break;
          case 'drop': case 'drop2': {
            const removed = stack.splice(start);
            // 就地计算只能替换旧值，不能先改写再用退格丢掉它的最后一份结果。
            for (const slot of removed) {
              if (slot.replaces?.some(level => !stack.some(s => s.replaces?.includes(level)))) {
                throw new AuthorizationDenied('不得丢弃替换旧栈对象后仅存的结果。');
              }
            }
            break;
          }
          case 'print': case 'printStack': case 'printScreen': {
            if (effect === 'printScreen' && (step.step !== 1 || !screenIdentity)) {
              throw new AuthorizationDenied('只能打印已核实的起始屏幕。');
            }
            prepared.print = effect === 'print' ? { kind: 'object', target: a.ref }
              : effect === 'printStack' ? { kind: 'stack', levels: stack.map(s => s.ref).reverse() }
              : { kind: 'screen', identity: screenIdentity! };
            // 草稿仅用于本机展示。签发前必须再走一次完整预检，按顺序逐份核对。
            if (draft) draft.push(prepared.print);
            else checkPrint(permit, prepared.print, prints++);
            break;
          }
          case 'compute': {
            if (random) {
              checkGeneration(permit, name, generations);
              prepared.generation = ++generations;
            }
            const result = computeFacts(name, args.map(s => s.facts), state);
            // 复制再运算会让同一个引用反复嵌套。限制展开成本，避免打印目标比对或序列化指数膨胀。
            const nodes = args.reduce((n, arg) => n + (arg.nodes ?? 1), 1);
            if (nodes > 1024) throw Error('对象来源展开后超过核验预算');
            const replaces = [...new Set(args.flatMap(s => s.old ? [s.old] : s.replaces ?? []))];
            stack.splice(start);
            for (const [i, facts] of result.entries()) {
              checkSize(facts, permit.maxElements);
              const ref = { cmd: name, args: args.map(s => s.ref),
                ...(outputs > 1 && { output: i + 1 }), ...(random && { generation: generations }) };
              stack.push({ facts, ref, nodes, replaces });
            }
            break;
          }
        }
        if (stack.length !== before - inputs + outputs) throw Error('无法确认命令栈效果');
      }
      if (stack.length > permit.maxDepth) throw Error('中间栈深度超过完整读回预算');
    }
    prepared.expected = stack.map(s => s.ref).reverse();
    prepared.checks = stack.map(({ facts: { kind, shape } }) => ({ kind, shape })).reverse();
    return prepared;
  };
}

// 模型只提交 input。授权和现场由宿主分别提供，不暴露给工具参数。
// 本函数无 MCP 客户端。所有步骤验证完才返回键序，失败回复绝不携带可执行前缀。
export function preflightSequence(input: unknown, permit: SequenceAuthority, scene: SequenceScene): PreparedSequence | SequenceReply {
  const result = projectSequence(input, permit, scene);
  if ('result' in result) return result;
  const { header, stack, identities, screenIdentity } = scene;
  return { ...result, baseline: { header, stack, identities, screenIdentity } };
}

// 审阅只返回依赖关系与打印目标。亮屏后仍须按真实模式完整预检。
export function previewEffects(input: unknown, permit: SequenceAuthority, scene: ReviewScene) {
  const prints: PrintGrant[] = [];
  const draft = projectSequence(input, permit, scene, { collect: prints });
  return 'result' in draft ? draft : { prints };
}

export function verifyEffects(input: unknown, permit: SequenceAuthority, scene: ReviewScene) {
  const checked = projectSequence(input, permit, scene, {});
  return 'result' in checked ? checked : { final: checked.steps.at(-1)!.expected };
}

function projectSequence(
  input: unknown, permit: SequenceAuthority, scene: ReviewScene, review?: { collect?: PrintGrant[] },
): Pick<PreparedSequence, 'steps' | 'keyCount'> | SequenceReply {
  const compiled = compileSequence(input, permit.inputs, permit.maxKeys);
  if ('result' in compiled) return compiled;
  const total = compiled.steps.length;
  let state: MathState = { angle: '' };
  if ('shutdown' in scene) {
    if (!review) return rejected(total, null, 'unsupported_state', '关机时只可审阅，不能执行。');
  } else {
    const header = parseDisplayHeader(scene.header);
    if (scene.model !== 'HP50g' || scene.rom !== '2.15' || !scene.ready ||
        header.mode !== 'RPN' || !header.exact || header.base !== 'DEC' || !header.angle) {
      return rejected(total, null, 'unsupported_state', '需要核实 HP 50g ROM 2.15 的精确十进制 RPN 主栈与键盘状态');
    }
    state = { angle: header.angle, cas: scene.cas };
  }
  if (![permit.maxDepth, permit.maxElements].every(limit => Number.isSafeInteger(limit) && limit > 0)) {
    return rejected(total, null, 'invalid_budget', '无法核实设备读回预算');
  }
  let position: number | null = null;
  try {
    checkIntent(permit);
    const stack = initial(scene, permit);
    const project = trace(permit, state, stack, 'shutdown' in scene ? undefined : scene.screenIdentity, review?.collect);
    const steps: PreparedStep[] = [];
    for (const step of compiled.steps) {
      position = step.step;
      const result = project(step);
      if (step.pending) {
        result.entry = pendingEntry(step.pending);
        if (!result.entry) {
          return rejected(total, position, 'unsupported_split', '无法在该位置核对命令行，请在同一步内完成录入');
        }
      }
      steps.push(result);
    }
    // 允许获准对象临时交换位置，但不能把旧值埋在新值中间，或改变保留对象之间的次序。
    let previous = Infinity;
    for (const { old } of stack) {
      if (old && old >= previous) throw new AuthorizationDenied('旧栈顺序未恢复。');
      previous = old ?? 0;
    }
    return { steps, keyCount: compiled.keyCount };
  } catch (error) {
    const code = error instanceof AuthorizationDenied ? 'unauthorized' : 'invalid_stack';
    return rejected(total, position, code, error instanceof Error ? error.message : '无法核实序列影响');
  }
}
