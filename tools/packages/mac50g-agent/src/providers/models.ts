import type { LLMProvider } from './provider.js';

// Keep separate API allowlists. A model name from a compatible endpoint
// cannot prove reasoning or image support.
export type ProviderName = 'claude' | 'openai' | 'deepseek';

const models: Record<ProviderName, ReadonlyMap<string, { vision: boolean }>> = {
  claude: new Map([
    ['claude-haiku-4-5-20251001', { vision: true }],
    ['claude-haiku-4-5', { vision: true }],
    ['claude-sonnet-4-6', { vision: true }],
    ['claude-opus-4-6', { vision: true }],
  ]),
  openai: new Map([
    ['gpt-5-mini', { vision: true }],
    ['gpt-5-mini-2025-08-07', { vision: true }],
    ['gpt-5', { vision: true }],
    ['gpt-5-2025-08-07', { vision: true }],
    ['gpt-5-nano', { vision: true }],
    ['gpt-5-nano-2025-08-07', { vision: true }],
  ]),
  deepseek: new Map([
    ['deepseek-flash', { vision: true }],
    ['deepseek-v4-flash', { vision: true }],
    ['deepseek-v4-pro', { vision: false }],
  ]),
};

const errors = {
  unsupported_reasoning_model: ['无法确认此模型支持思考和工具调用，请更换模型。',
    'Choose a model with verified support for reasoning and tool calls.'],
  unsupported_vision_model: ['此模型不能读取图片，请更换支持视觉的思考模型。',
    'This model cannot read images. Choose a reasoning model with vision support.'],
  model_truncated: ['模型输出被长度限制截断，未执行该轮输出。', 'The model reached its output limit. This turn was not executed.'],
  model_request_failed: ['模型请求失败，请检查模型、思考参数支持、地址和密钥。',
    'Model request failed. Check the model, reasoning support, endpoint and API key.'],
};

export class ModelError extends Error {
  constructor(readonly code: keyof typeof errors, detail?: string) {
    super(detail ?? errors[code][0]);
  }

  localized(language?: string): string {
    return errors[this.code][language === 'en' ? 1 : 0];
  }
}

export function supportedModels(name: ProviderName, available: string[]): string[] {
  // Apply local priority. Only a new configuration with no selection defaults to the first model.
  const listed = new Set(available);
  return [...models[name].keys()].filter(id => listed.has(id));
}

export function requireModel(name: ProviderName, id?: string, vision = false): string {
  if (!Object.hasOwn(models, name)) throw new ModelError('unsupported_reasoning_model');
  const model = id === undefined || id === '' ? models[name].keys().next().value : id;
  const capabilities = model && models[name].get(model);
  if (!capabilities) throw new ModelError('unsupported_reasoning_model');
  if (vision && !capabilities.vision) throw new ModelError('unsupported_vision_model');
  return model;
}

// Scripts and evaluations can bypass the web layer. Check built-in
// providers before clearing pending work or locking.
export function checkProvider({ name, model }: LLMProvider, vision = false): void {
  if (name === 'claude' || name === 'openai' || name === 'deepseek') requireModel(name, model, vision);
}
