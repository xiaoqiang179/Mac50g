import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { z } from 'zod';
import type { LLMProvider } from './provider.js';
import { streamCompletion } from './sdk.js';
import { ModelListError, requireModel, supportedModels, type ProviderName } from './models.js';

export type { ProviderName };

export interface ProviderOptions {
  apiKey: string;
  model?: string;
  baseURL?: string;
  fetch?: typeof fetch;
}

function apiBase(name: ProviderName, customURL?: string): string {
  const defaults = {
    claude: process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
    openai: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    deepseek: 'https://api.deepseek.com',
  };
  const base = (customURL || defaults[name]).replace(/\/+$/, '');
  // Preserve endpoint conventions. Claude takes the service root. The other
  // providers take the parent of Chat Completions.
  return name === 'claude' ? base + '/v1' : base;
}

const modelList = z.object({ data: z.array(z.object({ id: z.string() })) });

export function createProvider(name: ProviderName, options: ProviderOptions): LLMProvider {
  const model = requireModel(name, options.model);
  const baseURL = apiBase(name, options.baseURL);
  const { apiKey, fetch = globalThis.fetch } = options;
  const makeModel = (fetch: typeof globalThis.fetch) => name === 'claude'
    ? createAnthropic({ apiKey, baseURL, fetch })(model)
    : createOpenAICompatible({ apiKey, baseURL, fetch, name, includeUsage: true }).chatModel(model);
  const languageModel = makeModel(fetch);

  return {
    name,
    model,
    complete(request) {
      const observe = request.callbacks?.onOutbound;
      if (!observe) return streamCompletion(languageModel, name, request);
      // Scope the observer to one inference. Tool discovery and pre-model
      // rejections must produce no outbound event.
      const traced = makeModel((input, init) => {
        const response = fetch(input, init);
        try { observe(init?.body); } catch { /* Tracing must never stop or retry a send. */ }
        return response;
      });
      return streamCompletion(traced, name, request);
    },
    async listModels() {
      const headers: Record<string, string> = name === 'claude'
        ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
        : { Authorization: 'Bearer ' + apiKey };
      const response = await fetch(baseURL + '/models', { headers, redirect: 'error' });
      if (!response.ok) throw new ModelListError(response.status);
      return supportedModels(name, modelList.parse(await response.json()).data.map(item => item.id));
    },
  };
}
