import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { z } from 'zod';
import type { LLMProvider } from './provider.js';
import { streamCompletion } from './sdk.js';

export type ProviderName = 'claude' | 'openai' | 'deepseek';

export interface ProviderOptions {
  apiKey: string;
  model?: string;
  baseURL?: string;
  fetch?: typeof fetch;
}

const defaultModels = {
  claude: 'claude-3-5-sonnet-latest',
  openai: 'gpt-4o',
  deepseek: 'deepseek-chat',
};

function apiBase(name: ProviderName, customURL?: string): string {
  const defaults = {
    claude: process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
    openai: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    deepseek: 'https://api.deepseek.com',
  };
  const base = (customURL || defaults[name]).replace(/\/+$/, '');
  // 维持原设置的语义：Claude 填服务根地址，另两家填 Chat Completions 的上级地址。
  return name === 'claude' ? base + '/v1' : base;
}

const modelList = z.object({ data: z.array(z.object({ id: z.string() })) });

export function createProvider(name: ProviderName, options: ProviderOptions): LLMProvider {
  const model = options.model ?? defaultModels[name];
  const baseURL = apiBase(name, options.baseURL);
  const { apiKey, fetch = globalThis.fetch } = options;
  const languageModel = name === 'claude'
    ? createAnthropic({ apiKey, baseURL, fetch })(model)
    : createOpenAICompatible({ apiKey, baseURL, fetch, name, includeUsage: name === 'deepseek' }).chatModel(model);

  return {
    name,
    model,
    complete: request => streamCompletion(languageModel, name, request),
    async listModels() {
      const headers: Record<string, string> = name === 'claude'
        ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
        : { Authorization: 'Bearer ' + apiKey };
      const response = await fetch(baseURL + '/models', { headers, redirect: 'error' });
      if (!response.ok) throw new Error(`获取模型列表失败（HTTP ${response.status}）`);
      return modelList.parse(await response.json()).data.map(item => item.id);
    },
  };
}
