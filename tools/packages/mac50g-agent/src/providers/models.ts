import { localText, requestLanguage } from '../language.js';
import type { LLMProvider, ModelUsage } from './provider.js';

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

const errors = localText('en').modelErrors;

export class ModelListError extends Error {
  constructor(readonly status: number) {
    super(localText('en').web.modelList(status));
  }
}

export class ModelError extends Error {
  constructor(readonly code: keyof typeof errors, detail?: string) {
    super(detail ?? errors[code]);
  }

  localized(language?: string): string {
    return localText(requestLanguage(language)).modelErrors[this.code];
  }
}

// Only a fully received proposal rejected before dispatch is safe to revise.
// Never retain invalid names, arguments, provider reasoning or hidden replay fields.
export class ModelProposalError extends ModelError {
  constructor(
    readonly issue: 'tool_not_available' | 'invalid_tool_arguments' | 'expected_one_call',
    readonly usage?: ModelUsage,
    readonly offeredCalls: string[] = [],
  ) {
    super('model_request_failed', issue === 'expected_one_call' ? undefined :
      'The model returned an invalid tool call for ' +
        (issue === 'tool_not_available' ? 'an unavailable tool' : 'the supplied schema'));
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
export function checkProvider({ name, model }: Pick<LLMProvider, 'name' | 'model'>, vision = false): void {
  if (name === 'claude' || name === 'openai' || name === 'deepseek') requireModel(name, model, vision);
}
