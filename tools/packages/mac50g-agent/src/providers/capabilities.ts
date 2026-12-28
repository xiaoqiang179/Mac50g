import { createHash } from 'node:crypto';
import type { Protocol } from './endpoints.js';
import { ModelError, type ModelCapabilities, type ModelCatalog, type ProviderName, type ReasoningEffort } from './models.js';

export interface InferenceOptions {
  vision?: boolean;
  stream?: boolean;
  reasoningEffort?: ReasoningEffort;
  maxOutputTokens?: number;
}

type Metadata = { id: string } & Record<string, unknown>;
type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function supports(value: unknown): boolean | undefined {
  const flag = typeof value === 'boolean' ? value : fields(value).supported;
  return typeof flag === 'boolean' ? flag : undefined;
}

// A gateway can advertise a narrower limit than the backing model. Do not
// infer capacities from a model name, a sample response or ambiguous max_tokens.
function capacity(sources: Fields[], keys: string[]) {
  const values = sources.flatMap(source => keys.map(key => source[key]))
    .filter((value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
  return values.length ? Math.min(...values) : undefined;
}

// Read explicit statements only. A missing parameter or a successful /models
// response does not establish either support or incompatibility.
function advertised(item: Metadata, protocol: Protocol): ModelCapabilities {
  const common = fields(item.capabilities);
  const caps = { ...common, ...fields(common[protocol]) };
  const parameters = Array.isArray(item.supported_parameters) ? item.supported_parameters : [];
  const modalities = item.input_modalities ?? fields(item.architecture).input_modalities;
  const version = item.version ?? item.revision ?? item.created_at ?? item.created;
  const result: ModelCapabilities = { source: 'unknown' };
  if (typeof version === 'number' || typeof version === 'string') result.version = String(version);
  const limits = [item, common, fields(common[protocol]), fields(item.limits), fields(item.top_provider)];
  const contextWindow = capacity(limits, ['context_window', 'context_length', 'contextWindow',
    'max_context_tokens', 'max_context_length', 'max_context_window']);
  const maxOutputTokens = capacity(limits, ['max_output_tokens', 'max_completion_tokens', 'maxOutputTokens',
    'output_token_limit', 'outputTokenLimit']);
  if (contextWindow !== undefined) result.contextWindow = contextWindow;
  if (maxOutputTokens !== undefined) result.maxOutputTokens = maxOutputTokens;
  if (contextWindow || maxOutputTokens) result.source = 'metadata';
  const facts = {
    reasoning: supports(caps.reasoning ?? caps.thinking ?? item.supports_reasoning)
      ?? (parameters.includes('reasoning') || parameters.includes('reasoning_effort') ? true : undefined),
    tools: supports(caps.tools ?? caps.function_calling ?? item.supports_tools)
      ?? (parameters.includes('tools') ? true : undefined),
    vision: supports(caps.vision ?? caps.image_input ?? item.supports_vision)
      ?? (Array.isArray(modalities) && modalities.every(m => typeof m === 'string') ? modalities.includes('image') : undefined),
    stream: supports(caps.stream ?? caps.streaming ?? item.supports_streaming)
      ?? (parameters.includes('stream') ? true : undefined),
  };
  for (const key of ['reasoning', 'tools', 'vision', 'stream'] as const) {
    if (facts[key] !== undefined) {
      result[key] = facts[key];
      result.source = 'metadata';
    }
  }
  return result;
}

interface Entry {
  metadata: ModelCapabilities;
  probes: Map<string, ModelCapabilities>;
  reported?: string;
  pending?: symbol;
  listed: boolean;
}

// The process cache is isolated by endpoint, wire protocol and credential.
// Never retain the API key, a raw provider payload or the test inputs.
const profiles = new Map<string, Map<string, Entry>>();

export function capabilityScope(name: ProviderName, protocol: Protocol, baseURL: string,
    apiKey: string, options: InferenceOptions) {
  const credential = createHash('sha256').update(apiKey).digest('hex');
  const key = JSON.stringify([name, protocol, baseURL, credential]);
  let records = profiles.get(key);
  if (!records) {
    // The local service is long-lived. Bound obsolete account and proxy entries.
    if (profiles.size >= 64) profiles.delete(profiles.keys().next().value!);
    profiles.set(key, records = new Map());
  }
  const entries = records;
  const profile = JSON.stringify([options.reasoningEffort ?? (name === 'deepseek' ? 'high' : 'medium'),
    options.stream !== false]);

  function get(id: string): ModelCapabilities {
    const entry = entries.get(id);
    const probe = entry?.probes.get(profile);
    return { source: 'unknown', ...entry?.metadata, ...probe };
  }

  function catalog(items: Metadata[]): ModelCatalog {
    const models = new Set<string>();
    for (const item of items) {
      if (models.has(item.id)) continue;
      models.add(item.id);
      const metadata = advertised(item, protocol);
      const prior = entries.get(item.id);
      // A new revision behind an unchanged alias cannot inherit old evidence.
      if (!prior || JSON.stringify(metadata) !== JSON.stringify(prior.metadata)) {
        entries.set(item.id, { metadata, probes: new Map(), listed: true });
      } else prior.listed = true;
    }
    for (const [id, entry] of entries) if (entry.listed && !models.has(id)) entries.delete(id);
    return { models: [...models], unavailable: [],
      capabilities: Object.fromEntries([...models].map(id => [id, get(id)])) };
  }

  function beginProbe(id: string) {
    let entry = entries.get(id);
    if (!entry) {
      entry = { metadata: { source: 'unknown' }, probes: new Map(), listed: false };
      entries.set(id, entry);
    }
    // A failed retest must never leave a stale success in place.
    const pending = Symbol();
    entry.pending = pending;
    entry.probes.delete(profile);
    const target = entry;
    return (facts: ModelCapabilities, reported?: string) => {
      if (entries.get(id) !== target || target.pending !== pending) {
        throw new ModelError('unsupported_reasoning_model');
      }
      target.pending = undefined;
      // A new deployment invalidates every configuration tested against the
      // previous snapshot. Text-only tests never grant image capability.
      if (target.reported && reported && reported !== target.reported) {
        target.probes.clear();
        target.metadata = { source: 'unknown' };
      }
      target.reported = reported ?? target.reported;
      target.probes.set(profile, { ...facts });
      return get(id);
    };
  }

  function checkReceipt(id: string, reported: string) {
    const entry = entries.get(id);
    // Metadata identifies an alias, but the service may return its resolved
    // snapshot. Pin the first receipt, then reject any unannounced switch.
    if (entry && !entry.reported && entry.metadata.reasoning && entry.metadata.tools) {
      entry.reported = reported;
    }
    const expected = entry?.reported ?? id;
    if (reported === expected) return;
    // Stop before accepting operations if a gateway silently switched models.
    entries.delete(id);
    throw new ModelError('unsupported_reasoning_model');
  }

  return { get, catalog, beginProbe, checkReceipt };
}
