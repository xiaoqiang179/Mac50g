import { createHash } from 'node:crypto';
import { z } from 'zod';
import { throwIfAborted } from '../abort.js';
import type { ContentPart, MCPToolInfo, ToolCall } from '../providers/provider.js';
import { confirmedUnsent, SandboxFailure } from '../sandbox/client.js';
import { argumentHint, checkpointTool, empty, inputTools, readHistory, readSandbox } from '../sandbox/input.js';
import { SandboxMemory } from '../sandbox/memory.js';
import type { NativeFrame } from '../sandbox/receipt.js';
import { deviceAction, type DeviceAction, type SandboxAttempt, type SandboxSession } from '../sandbox/session.js';

const start = z.strictObject({ source: z.enum(['clean', 'copy', 'continue']) });
const history = z.strictObject({ from: z.int().positive().optional() });
function description(name: string, help: string, args: z.ZodType): MCPToolInfo {
  const { $schema, ...inputSchema } = z.toJSONSchema(args, { io: 'input' });
  return { name, description: help, inputSchema };
}
const enter = description('start_sandbox',
  'Explore privately. Choose clean for a fresh calculator, copy for a separately approved local foreground copy, ' +
  'or continue for the existing sandbox. Private results and tape never count as foreground delivery.', start);
const leave = description('return_to_foreground',
  'End private exploration without copying objects, opening documents or replaying keys. ' +
  'Read the current foreground again before planning the remaining work.', empty);
const inspect = description(readHistory.name, readHistory.description!, history);

type Result = { data: Record<string, unknown>; image?: ContentPart };
type Frame = Awaited<ReturnType<SandboxAttempt['perform']>>;

function feedback(data: Record<string, unknown>, image?: ContentPart): Result {
  return { data: { role: 'sandbox', delivered: false, ...data }, ...(image && { image }) };
}

function rejected(error: string, hint?: string) {
  return feedback({ status: 'rejected', inputSent: false, error, hint });
}

// The caller owns the model loop and authorizes copying before dispatch.
// No transcript, device token or command mirror is needed for a return.
export class Exploration {
  private turn?: SandboxAttempt;
  private inside = false;
  private busy = false;
  private task?: number;
  private attempt = 0;
  private usage?: NativeFrame['usage'];
  private readonly memory = new SandboxMemory();
  private readonly visits = new Map<string, number>();

  constructor(private readonly session: SandboxSession, private readonly controlTaskID?: string) {}

  get active() { return this.inside; }

  tools(): MCPToolInfo[] {
    if (!this.inside) return [enter];
    const tools = [leave, inspect, readSandbox];
    if (this.session.access === 'explore') {
      // A confirmed worker stop permits explicit recovery. A lost receipt first requires a fresh read.
      if (!this.turn?.halted || this.turn.latest) tools.push(checkpointTool);
      if (!this.turn?.halted) tools.push(...inputTools);
    }
    return tools;
  }

  private repetition(signature: unknown) {
    const key = createHash('sha256').update(JSON.stringify(signature)).digest('hex');
    const count = (this.visits.get(key) ?? 0) + 1;
    this.visits.set(key, count);
    return count > 1 ? { count, hint: 'Previously observed. Compare effects and adjust the method if needed.' } : undefined;
  }

  async handle(call: ToolCall, signal: AbortSignal): Promise<Result> {
    throwIfAborted(signal);
    if (this.busy) return rejected('busy');
    if (!this.tools().some(tool => tool.name === call.name)) return rejected('unavailable_tool');
    if (call.name === leave.name) {
      if (!empty.safeParse(call.arguments).success) return rejected('invalid_arguments');
      this.inside = false;
      return feedback({ action: leave.name, status: 'returned', inputSent: false, foregroundReadRequired: true,
        hint: 'Prior sandbox observations are history only. Re-read the foreground and verify any dependencies.' });
    }
    if (call.name === inspect.name) {
      const args = history.safeParse(call.arguments).data;
      if (!args) return rejected('invalid_arguments', inspect.description);
      const page = this.memory.history(args.from);
      return feedback({ status: 'ok', action: call.name, ...page, repeated: this.repetition([call.name, args.from ?? 1, page.total]) });
    }
    this.busy = true;
    try {
      if (call.name === enter.name) {
        const args = start.safeParse(call.arguments).data;
        if (!args) return rejected('invalid_arguments', enter.description);
        return await this.open(args.source, signal);
      }
      const input = deviceAction(call);
      if (!input || !this.turn || input.action === 'start') {
        return rejected('invalid_arguments', argumentHint(call.name, call.arguments));
      }
      if (this.turn.halted && !['observe', 'restore', 'restart'].includes(input.action)) {
        return rejected('missing_readback', 'Inspect or recover the private calculator first.');
      }
      return await this.run(input, signal);
    } catch (error) {
      throwIfAborted(signal);
      const code = error instanceof SandboxFailure ? error.code : 'disconnected';
      // Do not echo arbitrary transport payloads or local owner identifiers.
      const reason = /^[A-Za-z]{1,48}$/.test(code) ? code : 'disconnected';
      const unsent = confirmedUnsent(error);
      this.memory.record({ action: call.name, code: reason, inputSent: unsent ? false : null });
      if (unsent) {
        return rejected(reason, 'Check the selected source or arguments. No fallback was attempted.');
      }
      return feedback({ status: 'unknown', error: reason, inputSent: null,
        hint: 'A private action may have taken effect. Inspect the state before further input.' });
    } finally {
      this.busy = false;
    }
  }

  private async open(source: z.infer<typeof start>['source'], signal: AbortSignal) {
    if (source === 'copy' && !z.uuid().safeParse(this.controlTaskID).success) return rejected('accessDenied');
    // A visit within the same task re-reads the existing machine without
    // incrementing native budgets or replacing its lineage.
    if (source === 'continue' && this.turn) {
      const result = await this.run({ action: 'observe' }, signal, source);
      this.inside = true;
      return result;
    }
    const turn = this.session.explore(source === 'copy' ? { source, controlTaskID: this.controlTaskID! } : { source }, this.task);
    this.task = turn.task;
    this.turn = turn;
    turn.attempt = ++this.attempt;
    try {
      const result = await this.run({ action: 'start' }, signal, source);
      this.inside = true;
      return result;
    } catch (error) {
      this.turn = undefined;
      throw error;
    }
  }

  private verifyUsage({ usage }: Frame) {
    const previous = this.usage;
    if (previous && (usage.instructions < previous.instructions || usage.keys < previous.keys ||
        usage.paperBytes < previous.paperBytes)) throw new SandboxFailure('invalidUsage');
    this.usage = usage;
  }

  private async run(input: DeviceAction, signal: AbortSignal, source?: z.infer<typeof start>['source']) {
    const turn = this.turn!;
    const prior = turn.latest;
    const frame = await turn.perform(input, signal);
    throwIfAborted(signal);
    if (!turn.current()) throw new SandboxFailure('wrongSession');
    try { this.verifyUsage(frame); } catch (error) {
      turn.halted = true;
      turn.latest = undefined;
      throw error;
    }
    this.attempt = turn.attempt;
    const previous = source === 'continue' && turn.scope ? this.session.recall(turn.scope) : undefined;
    const recovery = this.memory.observe(input.action, input.operation, input.text, prior, frame);
    this.memory.record();
    if (turn.scope && frame.receipt) this.session.remember(turn.scope, this.memory.continuation());
    const { display, stack, evaluation, algebraicValue, printer, confirmed, submitted, requested, image,
      usage, outcome, stop, checkpoint, attempt } = frame;
    const repeated = this.repetition([display, stack, printer?.bytes, outcome, stop]);
    const status = turn.halted ? 'interrupted' : outcome === 'completed' ? 'ok' : outcome;
    const paper = printer && { available: true, bytes: printer.bytes, text: printer.text, addedBytes: printer.addedBytes };
    return feedback({
      action: input.action, source, attempt, status, outcome, stop, usage, checkpoint, saved: this.session.saved(),
      stack, evaluation, algebraicValue, paper, keys: confirmed.flat(), confirmed, submitted, requested,
      inputSent: confirmed.length ? true : submitted ? null : false,
      display: display && { ...display, softkeys: display.softKeys.map(slot => slot.label ?? slot.state) },
      ...(source && { legends: turn.legends }), repeated, recovery, previousTurnHistoryOnly: previous,
      ...(turn.halted && { hint: 'No settled observation. Inspect, restore or restart. Never assume the input had no effect.' }),
      ...(recovery && { historicalOnly: 'Earlier actions and prints do not establish current results.' }),
    }, image);
  }
}
