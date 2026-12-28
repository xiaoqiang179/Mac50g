import { ModelError, type ProviderName } from './models.js';

export type Protocol = 'responses' | 'chat' | 'messages';

const official = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  claude: 'https://api.anthropic.com',
};

// Preserve the original defaults for saved configurations missing a protocol.
// An explicit selection is authoritative even at a custom endpoint.
export function endpointFor(name: ProviderName, customURL?: string, legacyChat = false, selected?: Protocol) {
  const override = name === 'openai' ? process.env.OPENAI_BASE_URL
    : name === 'claude' ? process.env.ANTHROPIC_BASE_URL : undefined;
  const baseURL = (customURL || override || official[name]).trim().replace(/\/+$/, '');
  const native = baseURL === official[name] || (name === 'deepseek' && baseURL === official.deepseek + '/v1');
  const protocol = selected ?? (name === 'claude' ? 'messages' : native && !legacyChat ? 'responses' : 'chat');
  if (!['messages', 'chat', 'responses'].includes(protocol)) throw new ModelError('model_request_failed');
  return { baseURL: protocol === 'messages' && !baseURL.endsWith('/v1') ? baseURL + '/v1' : baseURL, protocol };
}
