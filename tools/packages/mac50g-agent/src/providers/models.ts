import { createHash } from 'node:crypto';
import { localText, requestLanguage } from '../language.js';
import type { Protocol } from './endpoints.js';
import type { LLMProvider, MCPToolInfo, ModelUsage } from './provider.js';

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

// Compare the action itself. Transport IDs, explanations and JSON member order
// can change even when the model proposes exactly the same operation.
export function proposalIdentity(name: string, input: unknown): string {
  const payload = JSON.stringify([name, input], (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const keys = Object.keys(value).filter(k => value !== input || k !== 'purpose');
    return Object.fromEntries(keys.sort().map(k => [k, value[k]]));
  });
  return createHash('sha256').update(payload).digest('hex');
}

// Report schema-owned labels and data types only. Arbitrary model text and
// undeclared property names cannot become instructions in a correction.
function describeArguments(tool: MCPToolInfo, input: unknown) {
  const type = (value: unknown) => Array.isArray(value) ? 'array[' + value.length + ']' :
    value === null ? 'null' : typeof value;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return tool.name + ' received ' + type(input);
  const entries = Object.entries(input);
  const schema = tool.inputSchema?.properties ?? {};
  const fields = entries.map(([name, value]) =>
    (Object.hasOwn(schema, name) ? name : '(undeclared)') + '=' + type(value));
  return tool.name + ' received ' + (fields.join(', ') || 'an empty object');
}

// Keep only an ephemeral comparison key for an offered tool. Never retain
// rejected names, arguments or hidden replay fields in an error or trace.
export class ModelProposalError extends ModelError {
  readonly #identity?: string;
  readonly diagnostic?: string;

  constructor(
    readonly issue: 'tool_not_available' | 'invalid_tool_arguments' | 'expected_one_call',
    readonly usage?: ModelUsage,
    rejected?: { tool: MCPToolInfo; input: unknown },
  ) {
    super('model_request_failed', issue === 'expected_one_call' ? undefined :
      'The model returned an invalid tool call for ' +
        (issue === 'tool_not_available' ? 'an unavailable tool' : 'the supplied schema'));
    if (rejected && issue === 'invalid_tool_arguments') {
      this.#identity = proposalIdentity(rejected.tool.name, rejected.input);
      this.diagnostic = describeArguments(rejected.tool, rejected.input);
    }
  }

  get identity() { return this.#identity; }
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
