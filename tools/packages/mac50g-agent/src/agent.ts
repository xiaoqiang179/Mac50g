import { status, type Language } from './language.js'
import { abortable, isAbortError, isTimeoutReason, RunStopped, throwIfAborted } from './abort.js'
import type { ManualSearchResult } from './assistant.js'
import { displayLayout, prepareCalculator, type PreparedCalculatorState } from './calculator-state.js'
import { errorRecord, type ConversationLog } from './conversation-log.js'
import type { MCPToolHandle } from './mcp-client.js'
import type { AgentEvent } from './events.js'
import type {
  ContentPart,
  ConversationMessage,
  LLMProvider,
  LLMResponse,
} from './providers/provider.js'
import { AuthorizationDenied } from './authorization.js'
import { createToolExecutor } from './tool-executor.js'
import { buildSystemPrompt } from './system-prompt.js'
import { readBack } from './verify.js'
import { boundTranscript, transcriptMessages } from './history.js'
import { assessConsistency } from './verification.js'

export interface AgentOptions {
  /** 最大 LLM 迭代轮数；省略或 Infinity 表示不限。网页和 CLI 会传入默认上限。 */
  maxIterations?: number;
  /** 整次任务墙钟超时毫秒。由 runAssistant 合成到 signal，这里只用于记录。 */
  timeoutMs?: number;
  settleMs?: number;
  /** 是否开启思考/推理模式。 */
  thinking?: boolean;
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
  answer: string;
  keys: string[];
  displayText?: string;
  stack?: { objectType?: string; text?: string };
  verified: boolean;
  /** 读回了非空的屏幕或栈。与 verified 分开：有读回不等于答复一致。 */
  readBack: boolean;
  /** 读回中有可比较的数值且与答复冲突。非数值动作任务不会触发回喂重试。 */
  mismatch: boolean;
  toolCallCount: number;
}

export interface AgentParams {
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

// LLM 工具循环 + 读回验证回环：启动即取工具表与键名注入系统提示，逐轮执行
// 模型产出的工具调用，读回屏幕/栈结果，最终返回答案与可验证证据。可选 onEvent
// 回调把进度（状态、工具调用、思考增量、答复增量、读回证据）逐步发布给网页 SSE
// 前端，实现实时思考过程与答复的流式展示。
export async function runAgent(params: AgentParams): Promise<AgentResult> {
  const progress = { keys: [] as string[] };
  try {
    return await runAgentLoop(params, progress);
  } catch (error) {
    if (error instanceof RunStopped) throw error;
    if (params.signal?.aborted || isAbortError(error)) {
      const listed = progress.keys.join(" ") || "无";
      if (isTimeoutReason(params.signal?.reason)) {
        throw new RunStopped(
          `${params.signal.reason.message}。已执行按键：${listed}`,
          "timeout",
          progress.keys,
        );
      }
      throw new RunStopped(`已取消。已执行按键：${listed}`, "cancelled", progress.keys);
    }
    throw error;
  }
}

async function runAgentLoop(
  params: AgentParams,
  progress: { keys: string[] },
): Promise<AgentResult> {
  const onEvent = params.onEvent;
  const log = params.log;
  const signal = params.signal;
  const options = {
    maxIterations: params.options?.maxIterations ?? Number.POSITIVE_INFINITY,
    settleMs: params.options?.settleMs ?? 400,
    thinking: params.options?.thinking ?? false,
    vision: params.options?.vision ?? false,
    autoPrepare: params.options?.autoPrepare ?? false,
    verificationRetries: params.options?.verificationRetries ?? 2,
  };

  onEvent?.(status('connecting', params.language));
  const tools = await abortable(params.mcp.listTools(signal), signal);
  const executor = createToolExecutor(tools, {
    mcp: params.mcp, vision: options.vision, lookupManual: params.lookupManual,
    keys: progress.keys, settleMs: options.settleMs, signal,
  });
  const llmTools = executor.tools;
  throwIfAborted(signal);
  const capabilities = await params.mcp.callTool('get_capabilities', {}, signal);
  const system = buildSystemPrompt(capabilities, llmTools, options.vision, params.language);

  let preparedState: PreparedCalculatorState | undefined;
  if (options.autoPrepare) {
    onEvent?.(status('reading', params.language));
    const id = 'prepare-calculator';
    const name = 'prepare_calculator';
    const args = {};
    onEvent?.({ type: 'tool_start', id, name, args });
    log?.write('tool_start', { phase: 'agent', id, name, args });
    try {
      preparedState = await prepareCalculator(params.mcp, signal);
      log?.write('tool_result', { phase: 'agent', id, name, args, result: preparedState });
      onEvent?.({ type: 'tool_result', id, name, args, result: preparedState });
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause);
      log?.write('tool_result', { phase: 'agent', id, name, args, error });
      onEvent?.({ type: 'tool_result', id, name, args, error });
      throw cause;
    }
  }

  const messages: ConversationMessage[] = [
    ...transcriptMessages(boundTranscript(params.history)),
    { role: 'user', content: params.intent },
  ];
  const keys = progress.keys;
  let toolCallCount = 0;
  let verificationRetries = 0;
  let denial: AuthorizationDenied | undefined;
  if (params.lookupManual) {
    const id = 'operation-manual-search';
    const name = 'search_hp50g_manual';
    const args = { query: params.intent };
    toolCallCount += 1;
    onEvent?.({ type: 'tool_start', id, name, args });
    log?.write('tool_start', { phase: 'agent', id, name, args });
    try {
      throwIfAborted(signal);
      const result = await params.lookupManual(params.intent, signal);
      log?.write('tool_result', { phase: 'agent', id, name, args, result });
      onEvent?.({ type: 'tool_result', id, name, args, result });
      if (result.results.length) {
        appendToLatestUser(messages, `SQLite 操作手册片段\n${stringify(result.results)}`);
      }
    } catch (cause) {
      if (signal?.aborted || isAbortError(cause)) throw cause;
      const error = cause instanceof Error ? cause.message : String(cause);
      log?.write('tool_result', { phase: 'agent', id, name, args, error });
      onEvent?.({ type: 'tool_result', id, name, args, error });
    }
  }
  if (preparedState) {
    appendToLatestUser(
      messages,
      `任务开始前的计算器状态（prepare_calculator 已自动执行）\n${stringify(preparedState)}`,
    );
  }

  log?.write('agent_setup', {
    system,
    tools: llmTools,
    messages,
    capabilities,
    options: {
      maxIterations: Number.isFinite(options.maxIterations) ? options.maxIterations : 'unlimited',
      settleMs: options.settleMs,
      thinking: options.thinking,
      vision: options.vision,
      autoPrepare: options.autoPrepare,
    },
  });

  for (let iteration = 0; ; iteration++) {
    throwIfAborted(signal);
    if (Number.isFinite(options.maxIterations) && iteration >= options.maxIterations) {
      const listed = keys.join(" ") || "无";
      throw new RunStopped(
        `超过最大迭代次数（${options.maxIterations}）。已执行按键：${listed}`,
        "iterations",
        keys,
      );
    }
    onEvent?.(status('thinking', params.language));
    log?.write('model_request', {
      phase: 'agent',
      iteration,
      messages,
      thinking: options.thinking,
    });
    const modelStartedAt = Date.now();
    let reasoning = '';
    let streamedText = '';
    let response: LLMResponse;
    try {
      response = await params.provider.complete({
        system,
        messages,
        tools: llmTools,
        thinking: options.thinking,
        signal,
        callbacks: {
          onReasoningDelta: (text) => {
            reasoning += text;
            onEvent?.({ type: 'reasoning_delta', text });
          },
          onTextDelta: (text) => {
            streamedText += text;
            onEvent?.({ type: 'answer_delta', text });
          },
        },
      });
    } catch (error) {
      log?.write('model_error', {
        phase: 'agent',
        iteration,
        error: errorRecord(error),
        durationMs: Date.now() - modelStartedAt,
      });
      throw error;
    }
    log?.write('model_response', {
      phase: 'agent',
      iteration,
      response,
      ...(reasoning ? { reasoning } : {}),
      ...(streamedText ? { streamedText } : {}),
      durationMs: Date.now() - modelStartedAt,
    });

    if (response.kind === 'final') {
      onEvent?.(status('verifying', params.language));
      const evidence = await readBack(params.mcp, options.settleMs, onEvent, signal);
      const verdict = assessConsistency(response.text, evidence);
      // 拒绝后即使旧栈值恰好出现在答复中，也不显示成功或自动要求模型再发键。
      if (denial) {
        verdict.verified = false;
        verdict.mismatch = false;
        verdict.reason = denial.message;
      }
      const iterationRoom = !Number.isFinite(options.maxIterations)
        || iteration + 1 < options.maxIterations;
      if (verdict.mismatch
        && verificationRetries < options.verificationRetries && iterationRoom) {
        verificationRetries += 1;
        onEvent?.({ type: 'answer_reset' });
        messages.push({
          role: 'assistant',
          content: response.text,
          toolCalls: [],
          ...(response.replay ? { replay: response.replay } : {}),
        });
        messages.push({
          role: 'user',
          content: [
            '计算器读回与你的答复不一致，不能标为已验证。',
            `屏幕：${evidence.displayText ?? '（无）'}`,
            `栈：${evidence.stack?.formula ?? evidence.stack?.text ?? '（无）'}`,
            verdict.reason,
            '请继续用按键修正，不要心算。修正后只报告读回值。',
          ].join('\n'),
        });
        continue;
      }
      onEvent?.({
        type: 'evidence',
        displayText: evidence.displayText,
        stack: evidence.stack,
        verified: verdict.verified,
        readBack: verdict.readBack,
        mismatch: verdict.mismatch,
        reason: verdict.reason,
      });
      log?.write('evidence', {
        displayText: evidence.displayText,
        stack: evidence.stack,
        verified: verdict.verified,
        readBack: verdict.readBack,
        mismatch: verdict.mismatch,
        reason: verdict.reason,
      });
      return {
        answer: response.text,
        keys,
        displayText: evidence.displayText,
        stack: evidence.stack,
        verified: verdict.verified,
        readBack: verdict.readBack,
        mismatch: verdict.mismatch,
        toolCallCount,
      };
    }

    messages.push({
      role: 'assistant',
      content: streamedText,
      toolCalls: response.calls,
      ...(response.replay ? { replay: response.replay } : {}),
    });
    for (const call of response.calls) {
      toolCallCount += 1;
      onEvent?.({ type: 'tool_start', id: call.id, name: call.name, args: call.arguments });
      log?.write('tool_start', {
        phase: 'agent',
        iteration,
        id: call.id,
        name: call.name,
        args: call.arguments,
      });
      const toolStartedAt = Date.now();
      // 单次工具调用失败不应中断整轮：把错误作为 tool_result 回喂给模型，让它
      // 在下一轮据错误纠正参数（例如模型给 read_display_text 误传了 level）。
      let result: unknown;
      let error: string | undefined;
      try {
        result = await executor.execute(call);
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) throw err;
        if (err instanceof AuthorizationDenied) denial = err;
        error = err instanceof Error ? err.message : String(err);
      }
      log?.write('tool_result', {
        phase: 'agent',
        iteration,
        id: call.id,
        name: call.name,
        args: call.arguments,
        ...(error ? { error } : { result }),
        durationMs: Date.now() - toolStartedAt,
      });
      onEvent?.({ type: 'tool_result', id: call.id, name: call.name, args: call.arguments, result, error });
      const content: string | ContentPart[] = error
        ? `工具调用失败：${error}`
        : call.name === 'read_display' && options.vision
          ? readDisplayContent(result)
          : stringify(result);
      messages.push({
        role: 'tool_result',
        toolCallId: call.id,
        name: call.name,
        content,
      });
    }
  }
}

function appendToLatestUser(messages: ConversationMessage[], extra: string): void {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'user') continue;
    messages[index] = { role: 'user', content: `${message.content}\n\n${extra}` };
    return;
  }
}

function stringify(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return JSON.stringify(value);
}
