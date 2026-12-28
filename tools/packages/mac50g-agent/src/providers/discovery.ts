import { z } from 'zod';
import { abortable, bindTimeoutSignal, isTimeoutReason, throwIfAborted } from '../abort.js';
import { classifyModels, ModelListError, type ProviderName } from './models.js';
import type { Protocol } from './endpoints.js';

const page = z.object({
  data: z.array(z.object({ id: z.string().trim().min(1) })),
  has_more: z.boolean().optional(),
  last_id: z.string().nullish(),
});

export class DiscoveryError extends Error {
  constructor(readonly code: 'modelsTimeout' | 'modelsNetwork' | 'modelsInvalid') {
    super(code);
  }
}

async function readPage(url: string, headers: Record<string, string>, send: typeof fetch, signal: AbortSignal) {
  // Only discovery is idempotent. Never replay a model completion or an HTTP rejection.
  for (let attempt = 0; ; attempt++) {
    try {
      throwIfAborted(signal);
      const response = await abortable(send(url, { headers, signal, redirect: 'error' }), signal);
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new ModelListError(response.status);
      }
      return page.parse(await abortable(response.json(), signal));
    } catch (error) {
      if (error instanceof ModelListError) throw error;
      if (isTimeoutReason(signal.reason)) throw new DiscoveryError('modelsTimeout');
      throwIfAborted(signal);
      if (error instanceof SyntaxError || error instanceof z.ZodError) throw new DiscoveryError('modelsInvalid');
      if (attempt) throw new DiscoveryError('modelsNetwork');
    }
  }
}

export async function discoverModels(name: ProviderName, protocol: Protocol, baseURL: string,
    apiKey: string, send: typeof fetch, parent?: AbortSignal) {
  // Share a single deadline across pagination and retries. An abandoned refresh
  // must not send the old credential again after an endpoint switch.
  const deadline = bindTimeoutSignal(parent, 15_000);
  try {
    const available = await listIDs(name, baseURL, apiKey, send, deadline.signal!);
    return classifyModels(name, protocol, available);
  } finally {
    deadline.dispose();
  }
}

async function listIDs(name: ProviderName, baseURL: string, apiKey: string, send: typeof fetch, signal: AbortSignal) {
  const headers: Record<string, string> = name === 'claude'
    ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
    : { Authorization: 'Bearer ' + apiKey };
  const ids: string[] = [];
  const seen = new Set<string>();
  let url = baseURL + '/models';
  for (;;) {
    const { data, has_more, last_id } = await readPage(url, headers, send, signal);
    ids.push(...data.map(item => item.id));
    if (!has_more) return ids;
    // Never follow a provider-supplied next URL with the user's credential.
    if (!last_id || seen.has(last_id)) throw new DiscoveryError('modelsInvalid');
    seen.add(last_id);
    const parameter = name === 'claude' ? 'after_id' : 'after';
    url = baseURL + '/models?' + parameter + '=' + encodeURIComponent(last_id);
  }
}
