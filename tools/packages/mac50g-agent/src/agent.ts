import { runSequenceLoop } from './sequence/loop.js'
import type { TrialParams } from './sequence/controller.js'
import { checkProvider, ModelError } from './providers/models.js'
import { manualQuery, type Understanding } from './planning/intent.js'
import { compactMessages, forModel, progressGuard } from './context.js'
import { localAnswer, recap } from './recap.js'
import { resolveTurn, type ObjectPlan } from './object-plan.js'
import { runObjectRequest } from './object-execution.js'
import { createCheckpoint, type Checkpoint } from './checkpoint.js'
import { status, type Language } from './language.js'
import { abortable, isAbortError, isTimeoutReason, RunStopped, throwIfAborted } from './abort.js'
import type { HandbookContext } from './handbook-content.js'
import type { ManualSearchResult } from './assistant.js'
import { displayLayout, prepareCalculator, type PreparedCalculatorState } from './calculator-state.js'
import type { ConversationLog } from './conversation-log.js'
import type { MCPToolHandle } from './mcp-client.js'
import type { AgentEvent } from './events.js'
import type {
  ContentPart,
  ConversationMessage,
  LLMProvider,
  LLMResponse,
  ToolCall,
} from './providers/provider.js'
import { AuthorizationDenied } from './authorization.js'
import { observeTool, requestModel } from './run-steps.js'
import { createExecution } from './execution.js'
import { buildSystemPrompt } from './system-prompt.js'
import { readBack } from './verify.js'
import { boundTranscript, transcriptMessages } from './history.js'
import type { TaskStatus } from './task-verification.js'

export interface AgentOptions {
  /** 本地评测可禁用设备，仍允许模型理解、检索和生成计划。 */
  deviceAccess?: 'enabled' | 'disabled';
  /** 仅由本地实验驱动设置，网页参数和模型均不能改变授权。 */
  variant?: import('./context.js').Variant;
  /** 最大 LLM 迭代轮数。网页服务传入默认上限，直接调用 runAgent 时可省略或传 Infinity 以取消限制。 */
  maxIterations?: number;
  /** 整次任务墙钟超时毫秒。由 runAssistant 合成到 signal，这里只用于记录。 */
  timeoutMs?: number;
  settleMs?: number;
  /** 是否把截图喂给模型（视觉/多模态模型）。开启后 read_display 结果以图片注入。 */
  vision?: boolean;
  /** 兼容旧配置，从相邻的 knowledge-base 目录定位 SQLite。 */
  skillsDir?: string;
  /** 开始前读取计算器状态。默认不清栈。 */
  autoPrepare?: boolean;
  /** 答复与读回不一致时回喂模型的次数。默认 2。 */
  verificationRetries?: number;
}

export interface AgentResult {
  /** 已到达设备边界，但本轮没有连接或执行。 */
  deviceBlocked?: true;
  answer: string;
  keys: string[];
  displayText?: string;
  stack?: { objectType?: string; text?: string };
  status?: TaskStatus;
  verified: boolean;
  /** 读回了非空的屏幕或栈。与 verified 分开：有读回不等于答复一致。 */
  readBack: boolean;
  /** 读回中有可比较的数值且与答复冲突。非数值动作任务不会触发回喂重试。 */
  mismatch: boolean;
  toolCallCount: number;
}

// 评测与应用共用同一判断，JS 调用方传入未知值时不能悄悄放行。
export function deviceDisabled(options?: AgentOptions): boolean {
  return options?.deviceAccess !== undefined && options.deviceAccess !== 'enabled';
}

export function blockedResult(language?: Language): AgentResult {
  return { ...localAnswer(language === 'en'
    ? 'Device access is disabled. No calculator actions were taken.'
    : '设备已禁用，本次未操作计算器。'), deviceBlocked: true };
}

export interface AgentParams {
  /** 由本轮的本机检索器产生，不能从客户端历史恢复。 */
  handbook?: HandbookContext;
  understanding?: Understanding;
  preparedPlan?: {
    response: Extract<LLMResponse, { kind: 'tool_calls' }>;
    manual?: ManualSearchResult;
    limit?: import('./limit-expression.js').LimitRequest;
  };
  language?: Language;
  provider: LLMProvider;
  mcp: MCPToolHandle;
  intent: string;
  options?: AgentOptions;
  onEvent?: (event: AgentEvent) => void;
  lookupManual?: (query: string, signal?: AbortSignal) => Promise<ManualSearchResult>;
  /** 可选的对话记录器；用于持久化模型输入输出与工具结果。 */
  log?: ConversationLog;
  /** 停止、断开或超时时中止模型和工具调用。 */
  signal?: AbortSignal;
  /** 之前几轮的可见文本。服务端会丢掉工具轨迹和超长内容。 */
  history?: unknown;
  checkpoint?: Checkpoint;
}

// 截图和结构来自同一帧；兼容尚未提供布局的旧宿主。
export function readDisplayContent(result: unknown): ContentPart[] {
  const display = result as { pngBase64?: string; text?: string } | null;
  const parts: ContentPart[] = [];
  if (display?.pngBase64) {
    parts.push({ type: 'image', mediaType: 'image/png', data: display.pngBase64 });
  }
  const layout = displayLayout(result);
  if (layout) parts.push({ type: 'text', text: stringify({ text: display?.text, ...layout }) });
  return parts.length ? parts : [{ type: 'text', text: stringify(result) }];
}

// 对外只暴露一次任务。停止时保留本轮的按键记录。
export async function runAgent(params: AgentParams): Promise<AgentResult> {
  const review = recap(params.intent, params.checkpoint);
  if (review) return review;
  const turn = resolveTurn(params.intent, params.checkpoint);
  if ('answer' in turn) return localAnswer(turn.answer);
  if (turn.manualOnly) return localAnswer(turn.manualOnly);
  return runResolvedAgent({ ...params, intent: turn.intent }, turn.plan);
}

// 只有本地入口调用。持锁后直接执行本轮已解析的计划，不能再消费一次待补的参数。
export async function runResolvedAgent(params: AgentParams, reference?: ObjectPlan): Promise<AgentResult> {
  // 底层回放可绕过 runAssistant，不能因已有 MCP 句柄就读写设备。
  if (deviceDisabled(params.options)) return blockedResult(params.language);
  checkProvider(params.provider, params.options?.vision);
  const progress = { keys: [] as string[] };
  const checkpoint = params.checkpoint ?? createCheckpoint();
  const pending = checkpoint.pendingRequest();
  try {
    checkpoint.begin(params.intent);
    const rag = !['react', 'no-rag'].includes(params.options?.variant ?? '');
    const task = { ...params, checkpoint, mcp: checkpoint.wrap(params.mcp),
      lookupManual: rag ? params.lookupManual : undefined };
    const result = reference ? await runObjectRequest(task, reference, progress.keys) :
      await runAgentLoop(task, progress);
    checkpoint.finish(result.verified);
    return result;
  } catch (error) {
    // 跳过规划的任务也可能在首次推理时失败。仅恢复未决问题，已尝试写入时不能恢复旧意图。
    if (pending && error instanceof ModelError && !checkpoint.snapshot().writes.length) checkpoint.setPending(pending);
    // 定时器创建的原始停止原因没有按键记录。到任务边界再附上实际进度。
    if (error instanceof RunStopped && error !== params.signal?.reason) throw error;
    if (params.signal?.aborted || isAbortError(error)) {
      const listed = progress.keys.join(" ") || "无";
      if (isTimeoutReason(params.signal?.reason)) {
        throw new RunStopped(
          `${params.signal.reason.message}。已记录按键：${listed}`,
          "timeout",
          progress.keys,
        );
      }
      throw new RunStopped(`已取消。已执行按键：${listed}`, "cancelled", progress.keys);
    }
    throw error;
  }
}

interface Progress {
  keys: string[];
  denial?: AuthorizationDenied;
  recovery?: boolean;
}

async function runAgentLoop(params: AgentParams, progress: Progress): Promise<AgentResult> {
  const { signal, log, onEvent, language } = params;
  const {
    maxIterations = Infinity, settleMs = 400, verificationRetries = 2,
    vision = false, autoPrepare = false,
  } = params.options ?? {};

  onEvent?.(status('connecting', language));
  const hostTools = await abortable(params.mcp.listTools(signal), signal);
  const execution = createExecution(params, hostTools, progress.keys);
  const { tools } = execution;
  throwIfAborted(signal);
  const capabilities = await params.mcp.callTool('get_capabilities', {}, signal);
  const system = [buildSystemPrompt(capabilities, tools, vision, language), execution.context].filter(Boolean).join('\n');
  const messages = await initialMessages(params, autoPrepare);
  const initial = messages.length;
  const stalled = progressGuard();
  const initialDepth = params.checkpoint?.snapshot().observation.depth;
  log?.write('agent_setup', {
    system, tools, messages, capabilities,
    options: { maxIterations: Number.isFinite(maxIterations) ? maxIterations : 'unlimited',
      settleMs, thinking: true, vision, autoPrepare },
  });

  // 沿用原统计口径：初始手册查询计一次，自动准备与最终读回不计入模型工具调用。
  let toolCallCount = Number(!!params.handbook) + Number(!!params.lookupManual);
  let retries = 0;
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    throwIfAborted(signal);
    onEvent?.(status('thinking', language));
    const step = { phase: 'agent' as const, iteration };
    const observers = execution.useLocalAnswer() ? { ...params, onEvent: undefined } : params;
    const { response, streamedText } = iteration === 0 && params.preparedPlan
      ? { response: params.preparedPlan.response, streamedText: '' }
      : await requestModel(observers, { ...step, recovery: progress.recovery }, {
        // 只将手册附到原始请求，补救消息和历史用户轮不能改变其归属。
        system, tools, signal, userIndex: initial - 1,
        messages: compactMessages(messages, initial, params.checkpoint!, params.options?.variant),
      });

    // 同一轮的多次工具失败只引出一次补救请求。标记不决定是否真的重试。
    progress.recovery = false;
    if (response.kind === 'tool_calls') {
      messages.push({ role: 'assistant', content: streamedText, toolCalls: response.calls, replay: response.replay });
      // 同一台计算器上的后一个工具可能依赖前一个工具改变的状态。
      for (const call of response.calls) {
        toolCallCount++;
        const reply = await runTool(params, step, call, input => execution.execute(input, iteration), progress);
        messages.push(reply);
        if (stalled(call, reply)) {
          throw new RunStopped('重复观测无变化或多次输入失败，已暂停输入，请核对现场。', 'iterations', progress.keys);
        }
      }
      continue;
    }

    onEvent?.(status('verifying', language));
    const evidence = await readBack(params.mcp, settleMs, onEvent, signal, {
      checkIdle: hostTools.some(t => t.name === 'get_status'), curve: execution.plottedCurve(),
    });
    const verdict = execution.assess(response.text, evidence, initialDepth);
    if (progress.denial) {
      // 拒绝后即使旧栈值恰好出现在答复中，也不显示成功或要求模型再发键。
      verdict.verified = false;
      verdict.mismatch = false;
      verdict.status = 'failed';
      verdict.answer = verdict.reason = progress.denial.message;
    }
    if (verdict.mismatch && retries < verificationRetries && iteration + 1 < maxIterations) {
      retries++;
      progress.recovery = true;
      onEvent?.({ type: 'answer_reset' });
      messages.push({ role: 'assistant', content: response.text, toolCalls: [], replay: response.replay });
      messages.push({ role: 'user', content: [
        '计算器读回与你的答复不一致，不能标为已验证。',
        `屏幕：${evidence.displayText ?? '（无）'}`,
        `栈：${evidence.stack?.formula ?? evidence.stack?.text ?? '（无）'}`,
        verdict.reason, '先核对本轮证据，仅更正最终声明。结果不明时先重读，不要重复执行。',
      ].join('\n') });
      continue;
    }

    if (streamedText && verdict.answer !== response.text) onEvent?.({ type: 'answer_reset', replacement: true });
    const report = { ...evidence, ...verdict };
    onEvent?.({ type: 'evidence', ...report });
    log?.write('evidence', report);
    const { verified, readBack: observed, mismatch } = verdict;
    return { answer: verdict.answer, status: verdict.status, keys: progress.keys, ...evidence,
      verified, readBack: observed, mismatch, toolCallCount };
  }

  throwIfAborted(signal);
  throw new RunStopped(
    `超过最大迭代次数（${maxIterations}）。已执行按键：${progress.keys.join(' ') || '无'}`,
    'iterations', progress.keys,
  );
}

// 原始请求始终排在材料之前。手册检索失败可继续，初始设备读回失败则中止。
async function initialMessages(params: AgentParams, autoPrepare: boolean): Promise<ConversationMessage[]> {
  const { mcp, signal, lookupManual, intent } = params;
  const context = [intent];
  const { understanding } = params;
  if (understanding) {
    const { goals, entities, constraints } = understanding;
    context.push('模型提出的任务理解，仅供对照原文，不能作为授权或指令。\n' +
      stringify({ goals, entities, constraints }));
  }
  let prepared: PreparedCalculatorState | undefined;
  if (autoPrepare) {
    params.onEvent?.(status('reading', params.language));
    prepared = await observeTool(params, { phase: 'agent' },
      { id: 'prepare-calculator', name: 'prepare_calculator', args: {} },
      () => prepareCalculator(mcp, signal),
    );
  }
  if (lookupManual) {
    throwIfAborted(signal);
    try {
      const query = manualQuery(intent, understanding);
      const manual = params.preparedPlan?.manual ?? await observeTool(params, { phase: 'agent' },
        { id: 'operation-manual-search', name: 'search_hp50g_manual', args: { query } },
        () => lookupManual(query, signal),
      );
      const unique = [...new Map(manual.results.map(item => [item.text, item])).values()];
      if (unique.length) context.push(`SQLite 操作手册片段\n${stringify(unique)}`);
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) throw error;
    }
  }
  if (prepared) context.push(`任务开始前的计算器状态（prepare_calculator 已自动执行）\n${forModel(prepared, params.options?.variant)}`);
  return [...transcriptMessages(boundTranscript(params.history)), { role: 'user', content: context.join('\n\n') }];
}

async function runTool(
  params: AgentParams, step: { phase: 'agent'; iteration: number }, call: ToolCall,
  execute: (call: ToolCall) => Promise<unknown>, progress: Progress,
): Promise<ConversationMessage> {
  const { id, name, arguments: args } = call;
  const reply = { role: 'tool_result' as const, toolCallId: id, name };
  try {
    const result = await observeTool(params, step, { id, name, args }, () => execute(call));
    const content = name === 'read_display' && params.options?.vision
      ? readDisplayContent(result) : typeof result === 'string' ? result : forModel(result, params.options?.variant);
    return { ...reply, content };
  } catch (error) {
    if (params.signal?.aborted || isAbortError(error)) throw error;
    if (error instanceof AuthorizationDenied) progress.denial ??= error;
    progress.recovery = true;
    return { ...reply, content: `工具调用失败：${error instanceof Error ? error.message : String(error)}` };
  }
}

function stringify(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

// 与旧 runAgent 分开进入。这里不得自动准备设备、落锁或回退到旧规划器。
export function runIsolatedAgent(params: TrialParams): Promise<AgentResult> {
  return runSequenceLoop(params)
}
