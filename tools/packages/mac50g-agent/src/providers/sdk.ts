import { jsonSchema, streamText, type LanguageModel, type LanguageModelUsage, type ToolSet } from 'ai';
import { z } from 'zod';
import { throwIfAborted } from '../abort.js';
import { ModelError, requireModel, type ProviderName } from './models.js';
import type { LLMProvider, LLMResponse, MCPToolInfo, ModelUsage } from './provider.js';
import { modelMessages } from './messages.js';

type Request = Parameters<LLMProvider['complete']>[0];

type ModelSettings = Pick<Parameters<typeof streamText>[0], 'maxOutputTokens' | 'providerOptions'>;

// 同一上限涵盖思考和正文。Flash 评测在发出请求前按此预留费用。
export const outputLimit = 16_384;

function modelSettings(name: ProviderName): ModelSettings {
  if (name === 'claude') {
    // Anthropic 适配器会把思考预算加回 max_tokens。
    const budgetTokens = 4096;
    return {
      maxOutputTokens: outputLimit - budgetTokens,
      providerOptions: { anthropic: { thinking: { type: 'enabled', budgetTokens } } },
    };
  }
  if (name === 'deepseek') {
    return { maxOutputTokens: outputLimit, providerOptions: { deepseek: { thinking: { type: 'enabled' } } } };
  }
  // OpenAI 推理模型的 Chat Completions 不接受通用适配器生成的 max_tokens。
  return { providerOptions: { openai: { reasoningEffort: 'medium', max_completion_tokens: outputLimit } } };
}

// 只声明可选工具，不提供 execute。执行权始终由本地串行循环持有。
function declarations(tools: MCPToolInfo[]): ToolSet {
  return Object.fromEntries(tools.map(tool => [tool.name, {
    description: tool.description,
    inputSchema: jsonSchema(tool.inputSchema ?? { type: 'object', properties: {} }),
  }]));
}

const argumentsObject = z.record(z.string(), z.unknown());
const providerFailure = z.object({ message: z.string().trim().min(1) });

// 兼容适配器会把缺报的分项填成 0。保留实际报告值，不能凭空认定没有推理或缓存命中。
const tokens = z.number().int().nonnegative().nullish();
const chatUsage = z.object({
  prompt_tokens: tokens, completion_tokens: tokens, prompt_cache_hit_tokens: tokens,
  prompt_tokens_details: z.object({ cached_tokens: tokens }).nullish(),
  completion_tokens_details: z.object({ reasoning_tokens: tokens }).nullish(),
});

function reportedUsage(name: ProviderName, usage: LanguageModelUsage): ModelUsage | undefined {
  const raw = name === 'claude' ? undefined : chatUsage.safeParse(usage.raw).data;
  const result: ModelUsage = raw ? {
    inputTokens: raw.prompt_tokens ?? undefined,
    outputTokens: raw.completion_tokens ?? undefined,
    reasoningTokens: raw.completion_tokens_details?.reasoning_tokens ?? undefined,
    cachedInputTokens: raw.prompt_cache_hit_tokens ?? raw.prompt_tokens_details?.cached_tokens ?? undefined,
  } : {
    inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
    reasoningTokens: usage.outputTokenDetails.reasoningTokens, cachedInputTokens: usage.inputTokenDetails.cacheReadTokens,
  };
  const { outputTokens, reasoningTokens } = result;
  if (outputTokens != null && reasoningTokens != null && outputTokens >= reasoningTokens) {
    result.textTokens = outputTokens - reasoningTokens;
  }
  return Object.values(result).some(value => value !== undefined) ? result : undefined;
}

function streamError(error: unknown): Error {
  if (error instanceof Error) return new ModelError('model_request_failed');
  // 流中错误可能是普通对象。仅提取消息，不将请求参数或完整对象带入日志。
  const parsed = providerFailure.safeParse(typeof error === 'string' ? { message: error } : error);
  return new ModelError('model_request_failed', parsed.data?.message);
}

export async function streamCompletion(
  model: Exclude<LanguageModel, string>, name: ProviderName, request: Request,
): Promise<LLMResponse> {
  throwIfAborted(request.signal);
  const needsVision = request.messages.some(({ content }) =>
    Array.isArray(content) && content.some(part => part.type === 'image'));
  requireModel(name, model.modelId, needsVision);
  const result = streamText({
    model,
    system: request.system,
    messages: modelMessages(request.messages, name),
    tools: declarations(request.tools),
    abortSignal: request.signal,
    maxRetries: 0,
    ...modelSettings(name),
    onError: () => {}, // 由下方流统一抛出，避免 SDK 默认打印请求上下文。
  });

  let usage: ModelUsage | undefined;
  for await (const part of result.fullStream) {
    if (part.type === 'error') {
      throwIfAborted(request.signal);
      throw streamError(part.error);
    }
    if (part.type === 'abort') throwIfAborted(request.signal);
    if (part.type === 'finish-step') {
      usage = reportedUsage(name, part.usage);
      request.callbacks?.onModelFinish?.(part.finishReason === 'length', usage);
    }
    if (part.type === 'reasoning-delta') request.callbacks?.onReasoningDelta?.(part.text);
    if (part.type === 'text-delta') request.callbacks?.onTextDelta?.(part.text);
  }
  throwIfAborted(request.signal);
  const reason = await result.finishReason;
  if (reason === 'length') throw new ModelError('model_truncated');
  // 传输中断也可能留下可解析的 JSON，只有明确结束的轮次才能交给本机执行。
  if (reason !== 'stop' && reason !== 'tool-calls') throw new ModelError('model_request_failed');

  // 兼容地址可能把请求转到另一型号。若响应报告了型号，也须准入后才能放行工具调用。
  const receipt = await result.response;
  if (receipt.modelId) requireModel(name, receipt.modelId, needsVision);
  const calls = (await result.toolCalls).map(call => {
    const args = argumentsObject.safeParse(call.input);
    if (call.invalid || !args.success) {
      throw new ModelError('model_request_failed', `模型返回了无效的工具调用：${call.toolName}`);
    }
    return { id: call.toolCallId, name: call.toolName, arguments: args.data };
  });
  const response: LLMResponse = calls.length
    ? { kind: 'tool_calls', calls }
    : { kind: 'final', text: await result.text };

  if (response.kind === 'final' && !response.text.trim()) throw new ModelError('model_request_failed');
  if (usage) response.usage = usage;

  if (name === 'claude' && calls.length) {
    // SDK 保留思考签名、隐藏块和工具顺序，下一轮原样带回。
    const assistant = receipt.messages.find(message => message.role === 'assistant');
    if (assistant) response.replay = { assistant };
  } else if (name === 'deepseek') {
    const reasoningContent = await result.reasoningText;
    if (reasoningContent) response.replay = { reasoningContent };
  }
  return response;
}
