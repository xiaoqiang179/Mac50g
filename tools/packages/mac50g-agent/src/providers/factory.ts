import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { z } from 'zod';
import type { LLMProvider } from './provider.js';
import { streamCompletion } from './sdk.js';
import { requireModel, supportedModels, type ProviderName } from './models.js';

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
  // 维持原设置的语义：Claude 填服务根地址，另两家填 Chat Completions 的上级地址。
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
      // 每次推理单独绑定观察者，避免并发运行串线。工具列表查询和无模型的拒绝不产生出站事件。
      const traced = makeModel((input, init) => {
        const response = fetch(input, init);
        try { observe(init?.body); } catch { /* 调试异常不能中断传输或触发重发。 */ }
        return response;
      });
      return streamCompletion(traced, name, request);
    },
    async listModels() {
      const headers: Record<string, string> = name === 'claude'
        ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
        : { Authorization: 'Bearer ' + apiKey };
      const response = await fetch(baseURL + '/models', { headers, redirect: 'error' });
      if (!response.ok) throw new Error(`获取模型列表失败（HTTP ${response.status}）`);
      return supportedModels(name, modelList.parse(await response.json()).data.map(item => item.id));
    },
  };
}
