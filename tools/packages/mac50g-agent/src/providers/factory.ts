import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LLMProvider } from './provider.js';
import { streamCompletion } from './sdk.js';
import { requireModel, type ProviderName } from './models.js';
import { endpointFor } from './endpoints.js';
import { discoverModels } from './discovery.js';
import { deepSeekRequest } from './responses.js';

export type { ProviderName };

export interface ProviderOptions {
  apiKey: string;
  model?: string;
  baseURL?: string;
  fetch?: typeof fetch;
  /** Frozen evaluations must keep the transport used to establish their budget. */
  legacyChat?: boolean;
}

export function createProvider(name: ProviderName, options: ProviderOptions): LLMProvider {
  const { baseURL, protocol } = endpointFor(name, options.baseURL, options.legacyChat);
  const model = requireModel(name, options.model, false, protocol);
  const { apiKey, fetch: send = globalThis.fetch } = options;
  const discover = (signal?: AbortSignal) => discoverModels(name, protocol, baseURL, apiKey, send, signal);

  return {
    name, model, protocol,
    discoverModels: discover,
    async listModels() { return (await discover()).models; },
    complete(request) {
      // Bound to one request so overlapping streams never share replay data or observers.
      const fetch: typeof send = (input, init) => {
        const outgoing = name === 'deepseek' && protocol === 'responses'
          ? deepSeekRequest(init, request.messages) : init;
        const response = send(input, { ...outgoing, redirect: 'error' });
        try { request.callbacks?.onOutbound?.(outgoing?.body); } catch { /* Never retry for a trace failure. */ }
        return response;
      };
      const config = { apiKey, baseURL, fetch };
      const languageModel = protocol === 'messages' ? createAnthropic(config)(model)
        : protocol === 'responses' ? createOpenAI(config).responses(model)
        : createOpenAICompatible({ ...config, name, includeUsage: true }).chatModel(model);
      return streamCompletion(languageModel, name, protocol, request);
    },
  };
}
