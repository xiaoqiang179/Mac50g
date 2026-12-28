import { localText, requestLanguage } from '../language.js';
import type { Protocol } from './endpoints.js';
import type { LLMProvider, ModelUsage } from './provider.js';

export type ProviderName = 'claude' | 'openai' | 'deepseek';
export type ReasoningEffort = 'low' | 'medium' | 'high';

// A missing field is unverified. A model ID on its own proves no capability.
export interface ModelCapabilities {
  source: 'metadata' | 'probe' | 'unknown';
  reasoning?: boolean;
  tools?: boolean;
  vision?: boolean;
  stream?: boolean;
  version?: string;
  /** Token capacities reported by the provider, independent of request settings. */
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface ModelCatalog {
  models: string[];
  capabilities?: Record<string, ModelCapabilities>;
  /** Legacy clients expect this array. Every returned ID is now selectable. */
  unavailable: [];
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

// These preferences keep existing scripts reproducible. Never compare a supplied
// ID with a default to establish support or infer a provider's capabilities.
const defaults: Record<ProviderName, string> = {
  openai: 'gpt-5.4-mini', deepseek: 'deepseek-flash', claude: 'claude-haiku-4-5-20251001',
};

export function requireModel(name: ProviderName, id?: string, _vision?: boolean, _protocol?: Protocol): string {
  if (!Object.hasOwn(defaults, name)) throw new ModelError('unsupported_reasoning_model');
  if (id === undefined || id === '') return defaults[name];
  if (typeof id !== 'string' || !id.trim() || /[\u0000-\u001f\u007f]/.test(id)) {
    throw new ModelError('unsupported_reasoning_model');
  }
  return id.trim();
}

// The web boundary verifies capabilities before constructing a device client.
// Injected simulation providers need no credentials or capability discovery.
export function checkProvider({ name, model }: Pick<LLMProvider, 'name' | 'model' | 'protocol'>, _vision?: boolean): void {
  if (name === 'claude' || name === 'openai' || name === 'deepseek') requireModel(name, model);
}
