import { z } from 'zod';
import { deviceDisabled } from '../agent.js';
import type { AssistantParams } from '../assistant.js';
import { ManualTool } from '../manual-tool.js';
import type { ContentPart, MCPToolInfo, ToolCall } from '../providers/provider.js';
import { observeTool } from '../run-steps.js';
import { sequenceTrace } from '../sequence/trace.js';
import { Exploration } from './exploration.js';
import { Foreground, type Observation } from './foreground.js';
import { historyTool, type TaskHistory } from './history.js';
import { operateTool, tool } from './input.js';
import type { TaskBudget } from './budget.js';

const empty = z.strictObject({});
const progress = z.strictObject({
  completed: z.array(z.string()), current: z.string(), pending: z.array(z.string()), waiting: z.string().optional(),
});
const question = z.strictObject({ question: z.string().trim().min(1) });
const read = tool('read_calculator', 'Read the live foreground stack, display, mode and physical keyboard without input. ' +
  'Only stack contains confirmed operands. deviceStack is a provisional memory sample and may belong to an editor or dialog.', empty);
const update = tool('update_progress', 'Show a short public work plan and current progress. Never include private reasoning.', progress);
const ask = tool('ask_user', 'Pause for clarification, missing information or a decision that changes the goal.', question);
const invalid = () => ({ data: { error: 'invalid_arguments', inputSent: false } });

// Only the host owns these handles. Tool inputs cannot select an endpoint,
// restore a grant or change which physical device receives the next action.
export class Actions {
  private readonly manual: ManualTool;
  private readonly exploration?: Exploration;
  private readonly deviceEnabled: boolean;
  readonly foreground: Foreground;
  private deliveryStart?: number;
  question?: string;

  constructor(private readonly params: AssistantParams, private readonly signal: AbortSignal,
      private readonly history: TaskHistory, private readonly budget: TaskBudget, controlTaskID?: string) {
    this.deviceEnabled = !deviceDisabled(params.options);
    this.manual = new ManualTool(params);
    this.foreground = new Foreground({ signal, history, budget, intent: params.intent,
      language: params.language, open: params.openCalculator });
    if (this.deviceEnabled && params.sandbox) this.exploration = new Exploration(params.sandbox, controlTaskID);
  }

  get privateMode() { return !!this.exploration?.active; }
  get pendingDelivery() {
    return this.privateMode || this.deliveryStart !== undefined && this.foreground.completed <= this.deliveryStart;
  }

  tools(): MCPToolInfo[] {
    const tools = [historyTool, update, ask];
    if (this.manual.available) tools.push(this.manual.available);
    if (this.exploration) tools.push(...this.exploration.tools());
    if (this.deviceEnabled && !this.privateMode) {
      tools.push(read);
      if (!this.foreground.uncertain && !this.foreground.declined) tools.push(operateTool);
    }
    return tools;
  }

  private async copyConsent() {
    const en = this.params.language === 'en';
    const approve = (scope: string) =>
      this.budget.ask({ kind: 'task', intent: this.params.intent, scope, highImpact: true });
    if (!await approve(en ? 'Copy the current calculator into a private local sandbox?'
      : '允许将当前计算器复制到本机的隔离沙箱吗？')) return false;
    const image = this.params.options?.vision === true;
    return approve(en ? 'Share readings from this copy with the selected provider, including objects and screen text' +
      (image ? ' and LCD images?' : '?') : '允许将副本中的对象、屏幕文字' + (image ? '和 LCD 图像' : '') +
      '发给当前选择的模型服务商吗？');
  }

  private async perform(call: ToolCall, iteration: number): Promise<Observation> {
    const { name, arguments: args } = call;
    if (name === update.name) {
      const plan = progress.safeParse(args).data;
      if (!plan) return invalid();
      this.params.onEvent?.({ type: 'progress', ...plan });
      this.history.record({ type: 'progress', role: this.privateMode ? 'sandbox' : 'foreground', action: JSON.stringify(plan) });
      return { data: { status: 'shown' } };
    }
    if (name === ask.name) {
      this.question = question.safeParse(args).data?.question;
      return this.question ? { data: { status: 'waiting' } } : invalid();
    }
    if (name === historyTool.name) return { data: this.history.lookup(args) as Record<string, unknown> };
    const trace = sequenceTrace(this.params.log, iteration, call.id);
    if (name === read.name) return empty.safeParse(args).success ? this.foreground.read(trace) : invalid();
    if (name === operateTool.name) return this.foreground.run(args, trace);
    if (!this.exploration) return invalid();
    if (name === 'start_sandbox' && args.source === 'copy' && !await this.copyConsent()) {
      return { data: { role: 'sandbox', error: 'copy_declined', inputSent: false } };
    }
    const result = await this.exploration.handle(call, this.signal);
    if (this.privateMode) this.deliveryStart = this.foreground.completed;
    if (result.data.foregroundReadRequired) this.foreground.returning();
    this.history.record({ type: 'sandbox', ...result.data });
    return result;
  }

  async run(call: ToolCall, iteration: number): Promise<string | ContentPart[]> {
    if (!this.tools().some(t => t.name === call.name)) {
      return JSON.stringify({ error: 'tool_not_available', inputSent: false });
    }
    // Foreground input checks its allowance after local validation and
    // before device access. Invalid proposals cannot spend a renewal.
    if (call.name !== operateTool.name) await this.budget.check();
    if (call.name === this.manual.available?.name) {
      const lookup = await this.manual.run(call, iteration, () => !this.signal.aborted, () => {});
      return lookup.content;
    }
    const { id, name, arguments: args } = call;
    let image: ContentPart | undefined;
    const data = await observeTool(this.params, { phase: 'agent', iteration }, { id, name, args }, async () => {
      const observation = await this.perform(call, iteration);
      image = observation.image;
      return observation.data;
    });
    if (data.error && data.role !== 'sandbox') {
      this.history.record({ type: 'failure', role: 'foreground', action: name, ...data });
    }
    const text = JSON.stringify({ ...data, budget: this.budget.snapshot() });
    return image && this.params.options?.vision ? [{ type: 'text', text }, image] : text;
  }
}
