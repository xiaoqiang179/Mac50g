import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LLMProvider } from './provider.js';
import { boundedOutput, checkSettings, completeModel, modelSettings } from './sdk.js';
import { ModelError, requireModel, type ModelCapabilities, type ProviderName } from './models.js';
import { endpointFor, type Protocol } from './endpoints.js';
import { discoverModels } from './discovery.js';
import { deepSeekRequest, normalizeDeepSeek } from './responses.js';
import { capabilityScope, type InferenceOptions } from './capabilities.js';
import { runProbe } from './probe.js';

export type { ProviderName };

export interface ProviderOptions extends InferenceOptions {
  apiKey: string;
  model?: string;
  baseURL?: string;
  protocol?: Protocol;
  fetch?: typeof fetch;
  /** Frozen evaluations must keep the transport used to establish their budget. */
  legacyChat?: boolean;
}

function resolve(name: ProviderName, options: ProviderOptions) {
  const { baseURL, protocol } = endpointFor(name, options.baseURL, options.legacyChat, options.protocol);
  const model = requireModel(name, options.model);
  const scope = capabilityScope(name, protocol, baseURL, options.apiKey, options);
  return { name, model, baseURL, protocol, scope };
}

export function getModelCapabilities(name: ProviderName, options: ProviderOptions): ModelCapabilities {
  const { scope, model } = resolve(name, options);
  return scope.get(model);
}

// Call before opening the calculator. Model descriptions supplied by a web
// client are not evidence. Only provider metadata or local test receipts count.
export function requireCapabilities(name: ProviderName, options: ProviderOptions): void {
  const { scope, model, protocol } = resolve(name, options);
  const facts = scope.get(model);
  modelSettings(name, protocol, { ...options, maxOutputTokens: boundedOutput(options, facts.maxOutputTokens) });
  if (!facts.reasoning || !facts.tools) throw new ModelError('unsupported_reasoning_model');
  if (options.vision !== false && !facts.vision) throw new ModelError('unsupported_vision_model');
  if (options.stream !== false && !facts.stream) throw new ModelError('model_request_failed');
}

export async function probeModel(name: ProviderName, options: ProviderOptions, approved: boolean,
    signal?: AbortSignal): Promise<ModelCapabilities> {
  if (approved !== true || typeof options.model !== 'string' || !options.model.trim()) {
    throw new ModelError('model_request_failed');
  }
  const resolved = resolve(name, options);
  const { protocol, model, scope } = resolved;
  const record = scope.beginProbe(model);
  let reasoning = false;
  let reported: string | undefined;
  const check = (id: string) => {
    if (reported && reported !== id) throw new ModelError('unsupported_reasoning_model');
    reported = id;
  };
  // The test can cost money. Bound it independently of a large task allowance.
  const limit = boundedOutput(options, scope.get(model).maxOutputTokens);
  const settings = modelSettings(name, protocol, { ...options, maxOutputTokens: limit });
  const budget = protocol === 'messages' ? limit - settings.maxOutputTokens! : 0;
  const maxOutputTokens = Math.min(limit, budget + 1024);
  const provider = makeProvider(resolved, { ...options, maxOutputTokens }, check, () => { reasoning = true; });
  const facts = await runProbe(provider, options.vision !== false, options.stream !== false, signal);
  // Accept positive reasoning evidence only. An HTTP success or reflected option
  // cannot by itself verify reasoning support.
  if (reasoning) facts.reasoning = true;
  return record(facts, reported);
}

export function createProvider(name: ProviderName, options: ProviderOptions): LLMProvider {
  const resolved = resolve(name, options);
  return makeProvider(resolved, { ...options }, reported => resolved.scope.checkReceipt(resolved.model, reported));
}

function makeProvider({ name, model, baseURL, protocol, scope }: ReturnType<typeof resolve>, options: ProviderOptions,
    check: (id: string) => void, observeReasoning?: () => void): LLMProvider {
  const { apiKey, fetch: send = globalThis.fetch } = options;
  const discover = (signal?: AbortSignal) => discoverModels(name, protocol, baseURL, apiKey, send, signal, options);
  const deepSeek = name === 'deepseek' && protocol === 'responses';
  return {
    name, model, protocol,
    discoverModels: discover,
    async listModels() { return (await discover()).models; },
    async complete(request) {
      // A catalog refresh can change a version behind the same ID. Resolve the
      // current bound for each submission, then freeze it through serialization.
      const effective = { ...options, maxOutputTokens: boundedOutput(options, scope.get(model).maxOutputTokens) };
      // Bound to one request so overlapping streams never share replay data or observers.
      const fetch: typeof send = async (input, init) => {
        const outgoing = deepSeek ? deepSeekRequest(init, request.messages) : init;
        checkSettings(name, protocol, effective, outgoing?.body);
        const response = send(input, { ...outgoing, redirect: 'error' });
        try { request.callbacks?.onOutbound?.(outgoing?.body); } catch { /* Never retry for a trace failure. */ }
        return deepSeek && options.stream === false ? normalizeDeepSeek(await response) : response;
      };
      const config = { apiKey, baseURL, fetch };
      const languageModel = protocol === 'messages' ? createAnthropic(config)(model)
        : protocol === 'responses' ? createOpenAI(config).responses(model)
        : createOpenAICompatible({ ...config, name, includeUsage: true }).chatModel(model);
      return completeModel(languageModel, name, protocol, request, effective, check, observeReasoning);
    },
  };
}
