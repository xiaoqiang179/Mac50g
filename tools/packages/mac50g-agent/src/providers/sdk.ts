import { generateText, jsonSchema, streamText, type LanguageModel, type LanguageModelUsage, type ToolSet } from 'ai';
import { z } from 'zod';
import { throwIfAborted } from '../abort.js';
import { ModelError, ModelProposalError, type ProviderName } from './models.js';
import type { LLMProvider, LLMResponse, MCPToolInfo, ModelUsage } from './provider.js';
import type { Protocol } from './endpoints.js';
import { completeResponse, ResponsesStream } from './responses.js';
import type { InferenceOptions } from './capabilities.js';
import { modelMessages, textOnly } from './messages.js';

type Request = Parameters<LLMProvider['complete']>[0];

type ModelSettings = Pick<Parameters<typeof streamText>[0], 'maxOutputTokens' | 'providerOptions'>;

// Some adapters normalize options against their bundled model metadata.
// Verify the serialized request before spending tokens on a changed configuration.
export function checkSettings(name: ProviderName, protocol: Protocol, options: InferenceOptions, body: unknown) {
  const wire = JSON.parse(String(body));
  const effort = options.reasoningEffort ?? (name === 'deepseek' ? 'high' : 'medium');
  const reasoning = protocol === 'messages'
    ? wire.thinking?.type === 'enabled' || wire.thinking?.type === 'adaptive'
    : (protocol === 'responses' ? wire.reasoning?.effort : wire.reasoning_effort) === effort;
  if (!reasoning) throw new ModelError('unsupported_reasoning_model');
  const limit = wire.max_output_tokens ?? wire.max_completion_tokens ?? wire.max_tokens;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > (options.maxOutputTokens ?? outputLimit) ||
      (wire.stream === true) !== (options.stream !== false)) throw new ModelError('model_request_failed');
}

// The limit includes reasoning and answer text. Flash evaluations reserve that cost before dispatch.
export const outputLimit = 16_384;
export const maximumOutputTokens = 262_144;

export function boundedOutput(options: InferenceOptions, advertised?: number): number {
  const requested = options.maxOutputTokens ?? outputLimit;
  if (!Number.isSafeInteger(requested) || requested < 1) throw new ModelError('model_request_failed');
  return Math.min(requested, advertised ?? maximumOutputTokens, maximumOutputTokens);
}

export function modelSettings(name: ProviderName, protocol: Protocol, options: InferenceOptions): ModelSettings {
  const deepSeek = name === 'deepseek';
  const reasoningEffort = options.reasoningEffort ?? (deepSeek ? 'high' : 'medium');
  const maxOutputTokens = boundedOutput(options);
  if (!['low', 'medium', 'high'].includes(reasoningEffort)) throw new ModelError('model_request_failed');
  if (protocol === 'responses') {
    // Keep the transcript local. DeepSeek Pro treats developer messages as user input.
    return { maxOutputTokens, providerOptions: { openai: {
      store: false, forceReasoning: true, parallelToolCalls: false,
      reasoningEffort, systemMessageMode: deepSeek ? 'system' : 'developer',
    } } };
  }
  if (protocol === 'messages') {
    // The Anthropic adapter adds the reasoning budget back to max_tokens.
    const budgetTokens = { low: 1024, medium: 4096, high: 8192 }[reasoningEffort];
    if (maxOutputTokens <= budgetTokens) throw new ModelError('model_request_failed');
    return {
      maxOutputTokens: maxOutputTokens - budgetTokens,
      providerOptions: { anthropic: { thinking: { type: 'enabled', budgetTokens } } },
    };
  }
  if (deepSeek) {
    return { maxOutputTokens, providerOptions: { deepseek: { thinking: { type: 'enabled' }, reasoningEffort } } };
  }
  // OpenAI reasoning models reject the generic adapter's max_tokens in Chat Completions.
  return { providerOptions: { [name]: { reasoningEffort, max_completion_tokens: maxOutputTokens } } };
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

export async function completeModel(
  model: Exclude<LanguageModel, string>, name: ProviderName, protocol: Protocol, request: Request,
  options: InferenceOptions, checkReceipt: (model: string) => void, observeReasoning?: () => void,
): Promise<LLMResponse> {
  throwIfAborted(request.signal);
  const noImages = options.vision === false;
  const settings = {
    model,
    system: request.system + (noImages
      ? '\nImages are disabled. Use verified text and stack readings. Disclose any missing visual evidence.' : ''),
    messages: modelMessages(noImages ? textOnly(request.messages) : request.messages, name, protocol),
    tools: declarations(request.tools, protocol),
    abortSignal: request.signal,
    maxRetries: 0,
    ...modelSettings(name, protocol, options),
  };
  let usage: ModelUsage | undefined;
  let toolStarted = false;
  const responses = protocol === 'responses' ? new ResponsesStream(name, checkReceipt, request.callbacks) : undefined;

  // Never retry on another endpoint, protocol or transport after a submission.
  const result = options.stream === false
    ? await generateText(settings).catch(error => {
        throwIfAborted(request.signal);
        throw error instanceof ModelError ? error : streamError(error);
      })
    : streamText({ ...settings, includeRawChunks: !!responses,
        onError: () => {}, // Never log SDK request details on failure.
      });
  if ('fullStream' in result) {
    // Never promote narration to an answer if a tool was announced but not assembled.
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
  } else {
    usage = reportedUsage(protocol, result.usage);
    request.callbacks?.onModelFinish?.(result.finishReason === 'length', usage);
  }
  throwIfAborted(request.signal);
  const reason = await result.finishReason;
  if (reason === 'length') throw new ModelError('model_truncated');
  if (reason !== 'stop' && reason !== 'tool-calls') throw new ModelError('model_request_failed');

  const receipt = await result.response;
  const responseReasoning = responses && ('fullStream' in result ? responses.finish() : completeResponse(result.response.body));
  if (receipt.modelId) checkReceipt(receipt.modelId);
  if (!('fullStream' in result)) {
    const thinking = responseReasoning || result.reasoningText;
    if (thinking) request.callbacks?.onReasoningDelta?.(thinking);
    if (result.text) request.callbacks?.onTextDelta?.(result.text);
  }
  if (observeReasoning && (usage?.reasoningTokens || responseReasoning || await result.reasoningText ||
      (await result.reasoning).some(part => !!part.providerMetadata?.openai?.reasoningEncryptedContent))) {
    observeReasoning();
  }
  const proposals = await result.toolCalls;
  if (!proposals.length && (reason !== 'stop' || toolStarted)) {
    throw new ModelProposalError('expected_one_call', usage);
  }
  const offered = new Map(request.tools.map(tool => [tool.name, tool]));
  const calls = proposals.map(call => {
    const tool = offered.get(call.toolName);
    if (!tool) throw new ModelProposalError('tool_not_available', usage);
    const args = argumentsObject.safeParse(call.input);
    if (call.invalid || !args.success) {
      throw new ModelProposalError('invalid_tool_arguments', usage, { tool, input: call.input });
    }
    return { id: call.toolCallId, name: call.toolName, arguments: args.data };
  });
  const response: LLMResponse = calls.length
    ? { kind: 'tool_calls', calls }
    : { kind: 'final', text: await result.text };

  if (response.kind === 'final' && !response.text.trim()) throw new ModelProposalError('expected_one_call', usage);
  if (usage) response.usage = usage;

  if ((protocol === 'messages' || (name !== 'deepseek' && responses)) && calls.length) {
    // Replay SDK reasoning signatures, hidden blocks, and tool order unchanged on the next turn.
    const assistant = receipt.messages.find(message => message.role === 'assistant');
    if (assistant) response.replay = { provider: name, protocol, assistant };
  } else if (name === 'deepseek') {
    const reasoningContent = responseReasoning ?? await result.reasoningText;
    if (reasoningContent) response.replay = { provider: name, protocol, reasoningContent };
  }
  return response;
}
