import { SequenceProblem } from './diagnostic.js';
import { AuthorizationDenied } from '../authorization.js';
import { parseDisplayHeader } from '../calculator-state.js';
import { compileSequence, type CompiledStep } from './compile.js';
import { checkSize, computeFacts, type MathState, type ValueFacts } from './effects.js';
import { encodeObject } from './object.js';
import { checkGeneration, checkPrint, type PrintGrant, type SequenceAuthority, type ValueRef } from './permissions.js';
import { sequenceStackSchema, type SequenceReply, type SequenceStack } from './result.js';
import { rejected } from './validation.js';
import { pendingEntry } from './entry.js';

export interface SequenceScene {
  model: string;
  rom: string;
  header: string;
  // Require a stable main stack, empty command line, standard key map, and no
  // held keys, modifiers, editors, or dialogs.
  ready: boolean;
  stack: SequenceStack;
  identities?: readonly string[]; // Raw IDs from the top down, only for checking access to existing objects.
  screenIdentity?: string;
  cas?: MathState['cas'];
}

// While off, only the protected depth is known. Old screens and assumed
// settings cannot authorize executable input.
export type ReviewScene = SequenceScene | { shutdown: true; depth: number };

// Check device state and approved actions only. Never reinterpret text to
// infer print, random generation, or stack rights.
type EffectLimits = Omit<SequenceAuthority, 'intent'>;

interface Slot {
  ref: ValueRef;
  facts: ValueFacts;
  old?: number;
  replaces?: number[];
  nodes?: number;
}

interface PreparedStep extends CompiledStep {
  entry?: NonNullable<ReturnType<typeof pendingEntry>>;
  // These dependencies and stack order await verification. They contain no
  // predicted values and cannot serve as readback.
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

function initial(scene: ReviewScene, permit: EffectLimits): Slot[] {
  if ('shutdown' in scene) {
    if (permit.stack?.length || !Number.isSafeInteger(scene.depth) || scene.depth < 0 || scene.depth > permit.maxDepth) {
      throw new AuthorizationDenied('offStack');
    }
    return Array.from({ length: scene.depth }, (_, i) => ({
      old: scene.depth - i, ref: { level: scene.depth - i }, facts: { kind: 'unknown' },
    }));
  }
  const parsed = sequenceStackSchema.safeParse(scene.stack);
  if (!parsed.success || parsed.data.depth > permit.maxDepth) throw new SequenceProblem('baselineLimit');
  const grants = permit.stack ?? [];
  if (new Set(grants.map(g => g.level)).size !== grants.length ||
      grants.some(g => !Number.isSafeInteger(g.level) || g.level < 1 || g.level > parsed.data.depth ||
        !g.identity || scene.identities?.[g.level - 1] !== g.identity)) {
    throw new AuthorizationDenied('missingObject');
  }
  return parsed.data.levels.map(({ level, type, value }): Slot => {
    const ref = { level };
    // Unauthorized bottom levels can stay unchanged. They must never
    // fill in missing operands for the model.
    if (!grants.some(g => g.level === level)) return { ref, old: level, facts: { kind: 'unknown' } };
    if (value === null) throw new SequenceProblem('unknownObject');
    const facts = encodeObject(value);
    if (facts.kind !== type) throw new SequenceProblem('objectType');
    checkSize(facts, permit.maxElements);
    return { ref, old: level, facts };
  }).reverse();
}

function trace(permit: EffectLimits, state: MathState, stack: Slot[], screenIdentity?: string, draft?: PrintGrant[]) {
  const access = new Map(permit.stack?.map(g => [g.level, g.access]));
  const copy = ({ ref, facts, nodes, replaces }: Slot): Slot => ({ ref, facts, nodes, replaces });
  let prints = 0, generations = 0;
  return (step: CompiledStep): PreparedStep => {
    const prepared: PreparedStep = { ...step, expected: [], checks: [] };
    for (const action of step.actions) {
      if (action.type === 'push') {
        checkSize(action.object, permit.maxElements);
        stack.push({ ref: { input: action.index + 1 }, facts: action.object });
      } else {
        const { command } = action;
        const { effect, inputs, outputs, name } = command;
        const printing = effect === 'print' || effect === 'printStack' || effect === 'printScreen';
        const random = name === 'RANM' || name === 'RAND';
        // One readback per step means combined actions obscure the side-effect
        // target and the safe scope for retries.
        if ((printing || random) && (step.actions.length !== 1 || step.keys.at(-1) !== command.keys.at(-1))) {
          throw new AuthorizationDenied('separateEffect');
        }
        const start = stack.length - inputs;
        if (start < 0) throw new SequenceProblem('operands');
        const args = stack.slice(start);
        // PRST consumes no operands but exposes every level. Check each
        // existing object's identity and read permission.
        for (const item of effect === 'printStack' ? stack : args) {
          if (!item.old) continue;
          const grant = access.get(item.old);
          if (!grant || effect === 'drop' || effect === 'drop2' || effect === 'compute' && grant !== 'replace') {
            throw new AuthorizationDenied('protectedObject');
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
            // An in-place update may replace an existing value. It cannot then use backspace to discard the
            // last copy of the result.
            for (const slot of removed) {
              if (slot.replaces?.some(level => !stack.some(s => s.replaces?.includes(level)))) {
                throw new AuthorizationDenied('lastReplacement');
              }
            }
            break;
          }
          case 'print': case 'printStack': case 'printScreen': {
            if (effect === 'printScreen' && (step.step !== 1 || !screenIdentity)) {
              throw new AuthorizationDenied('originalScreen');
            }
            prepared.print = effect === 'print' ? { kind: 'object', target: a.ref }
              : effect === 'printStack' ? { kind: 'stack', levels: stack.map(s => s.ref).reverse() }
              : { kind: 'screen', identity: screenIdentity! };
            // Drafts are for local display only. Repeat full preflight and verify every copy in order
            // before issuing the grant.
            if (draft) draft.push(prepared.print);
            else checkPrint(permit.prints, prepared.print, prints++);
            break;
          }
          case 'compute': {
            if (random) {
              checkGeneration(permit.generations, name, generations);
              prepared.generation = ++generations;
            }
            const result = computeFacts(name, args.map(s => s.facts), state);
            // Repeated copies and operations can nest the same reference. Bound expansion to avoid
            // exponential comparison or serialization costs.
            const nodes = args.reduce((n, arg) => n + (arg.nodes ?? 1), 1);
            if (nodes > 1024) throw new SequenceProblem('objectLimit');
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
        if (stack.length !== before - inputs + outputs) throw new SequenceProblem('stackEffect');
      }
      if (stack.length > permit.maxDepth) throw new SequenceProblem('depthLimit');
    }
    prepared.expected = stack.map(s => s.ref).reverse();
    prepared.checks = stack.map(({ facts: { kind, shape } }) => ({ kind, shape })).reverse();
    return prepared;
  };
}

// The model supplies input alone. State and authorization come separately
// from the host, outside the tool arguments.
// Keep MCP out of preflight. Return keys only after all steps pass. A
// failure must never include an executable prefix.
export function preflightSequence(input: unknown, permit: SequenceAuthority, scene: SequenceScene): PreparedSequence | SequenceReply {
  const result = projectSequence(input, permit, scene);
  if ('result' in result) return result;
  const { header, stack, identities, screenIdentity } = scene;
  return { ...result, baseline: { header, stack, identities, screenIdentity } };
}

// Review returns only dependencies and print targets. Repeat full
// preflight in the observed mode after power-on.
export function previewEffects(input: unknown, permit: EffectLimits, scene: ReviewScene) {
  const prints: PrintGrant[] = [];
  const draft = projectSequence(input, permit, scene, { collect: prints });
  return 'result' in draft ? draft : { prints };
}

export function verifyEffects(input: unknown, permit: EffectLimits, scene: ReviewScene) {
  const checked = projectSequence(input, permit, scene, {});
  if ('result' in checked) return checked;
  // Generation occupies one step and puts the sample at the top. Show
  // it for approval even if later consumed.
  const generated = checked.steps.flatMap(s => s.generation ? [s.expected[0]] : []);
  return { final: checked.steps.at(-1)!.expected, generated };
}

function projectSequence(
  input: unknown, permit: EffectLimits, scene: ReviewScene, review?: { collect?: PrintGrant[] },
): Pick<PreparedSequence, 'steps' | 'keyCount'> | SequenceReply {
  const compiled = compileSequence(input, permit.inputs, permit.maxKeys);
  if ('result' in compiled) return compiled;
  const total = compiled.steps.length;
  let state: MathState = { angle: '' };
  if ('shutdown' in scene) {
    if (!review) return rejected(total, null, 'unsupported_state', 'reviewOnly');
  } else {
    const header = parseDisplayHeader(scene.header);
    if (scene.model !== 'HP50g' || scene.rom !== '2.15' || !scene.ready ||
        header.mode !== 'RPN' || !header.exact || header.base !== 'DEC' || !header.angle) {
      return rejected(total, null, 'unsupported_state', 'requiredState');
    }
    state = { angle: header.angle, cas: scene.cas };
  }
  if (![permit.maxDepth, permit.maxElements].every(limit => Number.isSafeInteger(limit) && limit > 0)) {
    return rejected(total, null, 'invalid_budget', 'invalidLimit');
  }
  let position: number | null = null;
  try {
    const stack = initial(scene, permit);
    const project = trace(permit, state, stack, 'shutdown' in scene ? undefined : scene.screenIdentity, review?.collect);
    const steps: PreparedStep[] = [];
    for (const step of compiled.steps) {
      position = step.step;
      const result = project(step);
      if (step.pending) {
        result.entry = pendingEntry(step.pending);
        if (!result.entry) {
          return rejected(total, position, 'unsupported_split', 'splitEntry');
        }
      }
      steps.push(result);
    }
    // Approved objects may swap temporarily. Keep existing values out of the new
    // results and preserve their relative order.
    let previous = Infinity;
    for (const { old } of stack) {
      if (old && old >= previous) throw new AuthorizationDenied('originalOrder');
      previous = old ?? 0;
    }
    return { steps, keyCount: compiled.keyCount };
  } catch (error) {
    const code = error instanceof AuthorizationDenied ? 'unauthorized' : 'invalid_stack';
    return rejected(total, position, code, error instanceof SequenceProblem ? error.diagnostic : 'effectsFailed');
  }
}
