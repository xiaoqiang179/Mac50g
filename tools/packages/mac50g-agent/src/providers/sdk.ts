import { jsonSchema, streamText, type LanguageModel, type LanguageModelUsage, type ToolSet } from 'ai';
import { z } from 'zod';
import { throwIfAborted } from '../abort.js';
import { ModelError, ModelProposalError, requireModel, type ProviderName } from './models.js';
import type { LLMProvider, LLMResponse, MCPToolInfo, ModelUsage } from './provider.js';
import type { Protocol } from './endpoints.js';
import { ResponsesStream } from './responses.js';
import { modelMessages } from './messages.js';

type Request = Parameters<LLMProvider['complete']>[0];

type ModelSettings = Pick<Parameters<typeof streamText>[0], 'maxOutputTokens' | 'providerOptions'>;

// The limit includes reasoning and answer text. Flash evaluations reserve that cost before dispatch.
export const outputLimit = 16_384;

function modelSettings(name: ProviderName, protocol: Protocol): ModelSettings {
  if (protocol === 'responses') {
    // Keep the transcript local. DeepSeek Pro treats developer messages as user input.
    const deepSeek = name === 'deepseek';
    return {
      maxOutputTokens: outputLimit,
      providerOptions: { openai: {
        store: false, forceReasoning: true, parallelToolCalls: false,
        reasoningEffort: deepSeek ? 'high' : 'medium',
        systemMessageMode: deepSeek ? 'system' : 'developer',
      } },
    };
  }
  if (name === 'claude') {
    // The Anthropic adapter adds the reasoning budget back to max_tokens.
    const budgetTokens = 4096;
    return {
      maxOutputTokens: outputLimit - budgetTokens,
      providerOptions: { anthropic: { thinking: { type: 'enabled', budgetTokens } } },
    };
  }
  if (name === 'deepseek') {
    return { maxOutputTokens: outputLimit, providerOptions: { deepseek: { thinking: { type: 'enabled' } } } };
  }
  // OpenAI reasoning models reject the generic adapter's max_tokens in Chat Completions.
  return { providerOptions: { openai: { reasoningEffort: 'medium', max_completion_tokens: outputLimit } } };
}

// Omit execute from tool declarations. Only the local serial loop can run operations.
function declarations(tools: MCPToolInfo[], protocol: Protocol): ToolSet {
  return Object.fromEntries(tools.map(tool => [tool.name, {
    description: tool.description,
    // Some schemas have optional fields. Preserve them and validate each call locally.
    ...(protocol === 'responses' && { strict: false }),
    inputSchema: jsonSchema(tool.inputSchema ?? { type: 'object', properties: {} }),
  }]));
}

const argumentsObject = z.record(z.string(), z.unknown());
const providerFailure = z.object({ message: z.string().trim().min(1) });

// Compatible adapters fill absent usage fields with zero. Retain reported values so missing reasoning and
// cache data stay unknown.
const tokens = z.number().int().nonnegative().nullish();
const chatUsage = z.object({
  prompt_tokens: tokens, completion_tokens: tokens, prompt_cache_hit_tokens: tokens,
  prompt_tokens_details: z.object({ cached_tokens: tokens }).nullish(),
  completion_tokens_details: z.object({ reasoning_tokens: tokens }).nullish(),
});

const responseUsage = z.object({
  input_tokens: tokens, output_tokens: tokens,
  input_tokens_details: z.object({ cached_tokens: tokens }).nullish(),
  output_tokens_details: z.object({ reasoning_tokens: tokens }).nullish(),
});

function reportedUsage(protocol: Protocol, usage: LanguageModelUsage): ModelUsage | undefined {
  const raw = protocol === 'chat' ? chatUsage.safeParse(usage.raw).data : undefined;
  const receipt = protocol === 'responses' ? responseUsage.safeParse(usage.raw).data : undefined;
  const result: ModelUsage = receipt ? {
    inputTokens: receipt.input_tokens ?? undefined,
    outputTokens: receipt.output_tokens ?? undefined,
    reasoningTokens: receipt.output_tokens_details?.reasoning_tokens ?? undefined,
    cachedInputTokens: receipt.input_tokens_details?.cached_tokens ?? undefined,
  } : raw ? {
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
  // Stream errors can be plain objects. Extract only the message to keep request details out of the log.
  const parsed = providerFailure.safeParse(typeof error === 'string' ? { message: error } : error);
  return new ModelError('model_request_failed', parsed.data?.message);
}

export async function streamCompletion(
  model: Exclude<LanguageModel, string>, name: ProviderName, protocol: Protocol, request: Request,
): Promise<LLMResponse> {
  throwIfAborted(request.signal);
  const needsVision = request.messages.some(({ content }) =>
    Array.isArray(content) && content.some(part => part.type === 'image'));
  requireModel(name, model.modelId, needsVision, protocol);
  const responses = protocol === 'responses' ? new ResponsesStream(name, needsVision, request.callbacks) : undefined;
  const result = streamText({
    model,
    system: request.system,
    messages: modelMessages(request.messages, name, protocol),
    tools: declarations(request.tools, protocol),
    includeRawChunks: !!responses,
    abortSignal: request.signal,
    maxRetries: 0,
    ...modelSettings(name, protocol),
    onError: () => {}, // Throw in the stream below so the SDK never logs request context by default.
  });

  let usage: ModelUsage | undefined;
  // Never promote narration to an answer if a tool was announced but not assembled.
  let toolStarted = false;
  for await (const part of result.fullStream) {
    if (part.type === 'raw') responses?.observe(part.rawValue);
    if (part.type === 'error') {
      throwIfAborted(request.signal);
      throw streamError(part.error);
    }
    if (part.type === 'abort') {
      throwIfAborted(request.signal);
      throw new ModelError('model_request_failed');
    }
    if (part.type === 'tool-input-start' || part.type === 'tool-call') toolStarted = true;
    if (part.type === 'finish-step') {
      usage = reportedUsage(protocol, part.usage);
      request.callbacks?.onModelFinish?.(part.finishReason === 'length', usage);
    }
    if (part.type === 'reasoning-delta') request.callbacks?.onReasoningDelta?.(part.text);
    if (part.type === 'text-delta') request.callbacks?.onTextDelta?.(part.text);
  }
  throwIfAborted(request.signal);
  const reason = await result.finishReason;
  if (reason === 'length') throw new ModelError('model_truncated');
  // Interrupted streams may still yield valid JSON. Only explicitly finished turns can reach the executor.
  if (reason !== 'stop' && reason !== 'tool-calls') throw new ModelError('model_request_failed');

  // Compatible endpoints can reroute requests. Check any reported model against
  // the allowlist before accepting tool calls.
  const responseReasoning = responses?.finish();
  const receipt = await result.response;
  if (receipt.modelId) requireModel(name, receipt.modelId, needsVision, protocol);
  const proposals = await result.toolCalls;
  if (!proposals.length && (reason !== 'stop' || toolStarted)) {
    throw new ModelProposalError('expected_one_call', usage);
  }
  const offered = new Set(request.tools.map(t => t.name));
  const calls = proposals.map(call => {
    const args = argumentsObject.safeParse(call.input);
    if (call.invalid || !args.success) {
      throw new ModelProposalError(offered.has(call.toolName) ? 'invalid_tool_arguments' : 'tool_not_available', usage);
    }
    return { id: call.toolCallId, name: call.toolName, arguments: args.data };
  });
  const response: LLMResponse = calls.length
    ? { kind: 'tool_calls', calls }
    : { kind: 'final', text: await result.text };

  if (response.kind === 'final' && !response.text.trim()) throw new ModelProposalError('expected_one_call', usage);
  if (usage) response.usage = usage;

  if ((name === 'claude' || (name === 'openai' && responses)) && calls.length) {
    // Replay SDK reasoning signatures, hidden blocks, and tool order unchanged on the next turn.
    const assistant = receipt.messages.find(message => message.role === 'assistant');
    if (assistant) response.replay = { provider: name, protocol, assistant };
  } else if (name === 'deepseek') {
    const reasoningContent = responseReasoning ?? await result.reasoningText;
    if (reasoningContent) response.replay = { provider: name, protocol, reasoningContent };
  }
  return response;
}
