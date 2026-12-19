import { status, type Language } from './language.js'
import { abortable, isAbortError, isTimeoutReason, RunStopped, throwIfAborted } from './abort.js'
import type { ManualSearchResult } from './assistant.js'
import { displayLayout, prepareCalculator, userAskedToClearStack, type PreparedCalculatorState } from './calculator-state.js'
import { errorRecord, type ConversationLog } from './conversation-log.js'
import type { MCPToolHandle } from './mcp-client.js'
import type { AgentEvent } from './events.js'
import type {
  ContentPart,
  ConversationMessage,
  LLMProvider,
  LLMResponse,
  MCPToolInfo,
} from './providers/provider.js'
import { enrichStackResult } from './stack-formula.js'
import { buildSystemPrompt } from './system-prompt.js'
import { extractKeys, readBack } from './verify.js'
import { boundTranscript, transcriptMessages } from './history.js'
import { assessConsistency } from './verification.js'
import { enterNumber, NUMBER_ENTRY_TOOL } from './number-entry.js'
import { readAfterKeys } from './key-readback.js'
import { enterRPN, RPN_ENTRY_TOOL } from './rpn-entry.js'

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

// 文本模型无法理解截图，`read_display`（返回 pixels/png）只对多模态模型有意义。
// vision=false 时从 LLM 工具面剔除 read_display，只留 read_display_text（确定性字形
// 读屏），从源头避免模型调用截图工具后拿到无法使用的 base64 图；vision=true 时保留
// read_display，且其返回的 pngBase64 会转成图片内容块直接交给模型“看屏”。
const SESSION_TOOLS = new Set(['lock_input', 'unlock_input']);

function filterLLMTools(tools: MCPToolInfo[], vision: boolean): MCPToolInfo[] {
  return tools.filter((tool) => {
    if (SESSION_TOOLS.has(tool.name)) return false;
    return vision || tool.name !== 'read_display';
  });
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
  const tools: MCPToolInfo[] = await abortable(params.mcp.listTools(signal), signal);
  const autoRead = ['press_keys', 'get_status', 'read_display_text'].every(
    name => tools.some(tool => tool.name === name),
  );
  const heldKeys = new Set<string>();
  const llmTools = filterLLMTools(tools, options.vision).map(tool => {
    if (!autoRead || tool.name !== 'press_keys') return tool;
    return { ...tool, description: (tool.description ?? '') +
      '按键执行后自动返回 display（文字、位置、选中项、软键）。组合键在最后一次 hold_key 释放后读回。' };
  });
  if (autoRead && tools.some(tool => tool.name === 'read_stack')) {
    llmTools.push(NUMBER_ENTRY_TOOL, RPN_ENTRY_TOOL);
  }

  if (params.lookupManual) {
    llmTools.push({
      name: 'search_hp50g_manual',
      description: '通过 SQLite 查找 HP 50g 的操作步骤、菜单名和读回方法。可按当前界面、RPN/ALG 和命令名补查。',
      inputSchema: {
        type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false,
      },
    });
  }
  llmTools.push({
    name: 'prepare_calculator',
    description: '重新读取计算器状态并释放 AI 仍按住的键。默认保留栈。只有用户本轮明确要求清空、重置或重新开始时才传 clearStack:true。',
    inputSchema: {
      type: 'object',
      properties: { clearStack: { type: 'boolean' } },
      additionalProperties: false,
    },
  });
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
      preparedState = await prepareCalculator(params.mcp, {
        settleMs: options.settleMs, signal, clearStack: false,
      });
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
        throwIfAborted(signal);
        if (call.name === 'prepare_calculator') {
          const wantsClear = call.arguments.clearStack === true;
          if (wantsClear && !userAskedToClearStack(params.intent)) {
            throw new Error('清空栈需要用户在本轮明确要求。当前栈会保留。');
          }
          result = await prepareCalculator(params.mcp, {
            settleMs: options.settleMs, signal, clearStack: wantsClear,
          });
          heldKeys.clear();
        } else if (call.name === 'search_hp50g_manual' && params.lookupManual) {
          const query = call.arguments.query;
          if (typeof query !== 'string' || !query.trim()) throw new Error('手册查询需要非空 query');
          result = await params.lookupManual(query, signal);
        } else if (call.name === NUMBER_ENTRY_TOOL.name && llmTools.includes(NUMBER_ENTRY_TOOL)) {
          if (heldKeys.size) throw new Error('请先释放按住的键，再直接录入');
          result = await enterNumber(params.mcp, call.arguments, keys, options.settleMs, signal);
        } else if (call.name === RPN_ENTRY_TOOL.name && llmTools.includes(RPN_ENTRY_TOOL)) {
          if (heldKeys.size) throw new Error('请先释放按住的键，再直接录入');
          if (typeof call.arguments.value === 'string' && call.arguments.value.trim() === 'CLEAR' &&
              !userAskedToClearStack(params.intent)) {
            throw new Error('清空栈需要用户在本轮明确要求。当前栈会保留。');
          }
          result = await enterRPN(params.mcp, call.arguments.value, keys, options.settleMs, signal);
        } else {
          result = await params.mcp.callTool(call.name, call.arguments, signal);
          const response = result as { accepted?: string[] | boolean; cancelled?: boolean };
          if (call.name === 'press_keys') {
            const accepted = Array.isArray(response?.accepted) ? response.accepted : extractKeys(call.arguments);
            keys.push(...accepted);
            if (autoRead && accepted.length && !response?.cancelled) {
              result = heldKeys.size
                ? { ...response, deferredUntilRelease: true }
                : { ...response, ...await readAfterKeys(params.mcp, options.settleMs, false, signal) };
            }
          } else if (call.name === 'hold_key' && response?.accepted !== false) {
            const key = String(call.arguments.key ?? '');
            const down = call.arguments.down === true;
            if (key) keys.push(key + (down ? '↓' : '↑'));
            if (down) heldKeys.add(key);
            else if (heldKeys.delete(key) && !heldKeys.size && autoRead) {
              result = { ...response, ...await readAfterKeys(params.mcp, options.settleMs, false, signal) };
            }
          } else if (call.name === 'cancel') {
            heldKeys.clear();
          }
        }
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) throw err;
        error = err instanceof Error ? err.message : String(err);
      }
      // 代数对象由 agent 侧确定性还原成公式后再交给模型，避免模型从像素猜公式。
      if (!error && call.name === 'read_stack') {
        result = enrichStackResult(result);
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
