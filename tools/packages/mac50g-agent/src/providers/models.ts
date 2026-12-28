import { localText, requestLanguage } from '../language.js';
import type { Protocol } from './endpoints.js';
import type { LLMProvider, ModelUsage } from './provider.js';

// Keep separate API allowlists. A model name from a compatible endpoint
// cannot prove reasoning or image support.
export type ProviderName = 'claude' | 'openai' | 'deepseek';

// Only combinations with reasoning, local function calls and streaming belong
// here. Order is the preference for an empty selection, never a saved override.
interface Capability {
  protocols: readonly Protocol[];
  vision: boolean;
}

const both: Capability = { protocols: ['responses', 'chat'], vision: true };
const responses: Capability = { protocols: ['responses'], vision: true };
const chat: Capability = { protocols: ['chat'], vision: true };
const messages: Capability = { protocols: ['messages'], vision: true };
const models: Record<ProviderName, ReadonlyMap<string, Capability>> = {
  claude: new Map([
    ['claude-haiku-4-5-20251001', messages],
    ['claude-haiku-4-5', messages],
    ['claude-sonnet-4-6', messages],
    ['claude-opus-4-6', messages],
  ]),
  openai: new Map([
    ['gpt-5.4-mini', both],
    ['gpt-5.4-mini-2026-03-17', both],
    ['gpt-6.1-terra', responses],
    ['gpt-6-luna', responses],
    ['gpt-6.2-sol', responses],
    ['gpt-6.3-astra', responses],
    ['gpt-5.6-terra', both],
    ['gpt-5.6-luna', both],
    ['gpt-5.6-sol', both],
    ['gpt-5.5', both],
    ['gpt-5.5-2026-04-23', both],
    ['gpt-5.4', both],
    ['gpt-5.4-2026-03-05', both],
    ['gpt-5.2', both],
    ['gpt-5.2-2025-12-11', both],
    // These IDs retired on OpenAI. Existing compatible services can still offer them.
    ['gpt-5-mini', chat],
    ['gpt-5-mini-2025-08-07', chat],
    ['gpt-5', chat],
    ['gpt-5-2025-08-07', chat],
    ['gpt-5-nano', chat],
    ['gpt-5-nano-2025-08-07', chat],
  ]),
  deepseek: new Map<string, Capability>([
    ['deepseek-flash', both],
    ['deepseek-v4-flash', both],
    ['deepseek-v4-pro', { ...both, vision: false }],
  ]),
};

export interface ModelCatalog {
  models: string[];
  unavailable: { id: string; reason: 'unsupported' | 'unverified' }[];
}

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
  ) {
    super('model_request_failed', issue === 'expected_one_call' ? undefined :
      'The model returned an invalid tool call for ' +
        (issue === 'tool_not_available' ? 'an unavailable tool' : 'the supplied schema'));
  }
}

export function classifyModels(name: ProviderName, protocol: Protocol, available: string[]): ModelCatalog {
  const listed = new Set(available);
  const catalog: ModelCatalog = { models: [], unavailable: [] };
  for (const [id, capability] of models[name]) {
    if (capability.protocols.includes(protocol) && listed.delete(id)) catalog.models.push(id);
  }
  for (const id of listed) {
    catalog.unavailable.push({ id, reason: models[name].has(id) ? 'unsupported' : 'unverified' });
  }
  return catalog;
}

export function requireModel(name: ProviderName, id?: string, vision = false,
    protocol: Protocol = name === 'claude' ? 'messages' : 'responses'): string {
  if (!Object.hasOwn(models, name)) throw new ModelError('unsupported_reasoning_model');
  const model = id === undefined || id === '' ? models[name].keys().next().value : id;
  const capabilities = model && models[name].get(model);
  if (!capabilities || !capabilities.protocols.includes(protocol)) throw new ModelError('unsupported_reasoning_model');
  if (vision && !capabilities.vision) throw new ModelError('unsupported_vision_model');
  return model;
}

// Scripts and evaluations can bypass the web layer. Check built-in
// providers before clearing pending work or locking.
export function checkProvider({ name, model, protocol }: Pick<LLMProvider, 'name' | 'model' | 'protocol'>, vision = false): void {
  if (name === 'claude' || name === 'openai' || name === 'deepseek') requireModel(name, model, vision, protocol);
}
