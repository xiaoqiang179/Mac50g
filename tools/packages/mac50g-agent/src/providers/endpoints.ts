import type { ProviderName } from './models.js';

export type Protocol = 'responses' | 'chat' | 'messages';

const official = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  claude: 'https://api.anthropic.com',
};

// Existing non-vendor endpoints implement Chat Completions. Never probe an
// alternate URL or retry a failed inference under a different protocol.
export function endpointFor(name: ProviderName, customURL?: string, legacyChat = false) {
  const override = name === 'openai' ? process.env.OPENAI_BASE_URL
    : name === 'claude' ? process.env.ANTHROPIC_BASE_URL : undefined;
  const baseURL = (customURL || override || official[name]).trim().replace(/\/+$/, '');
  if (name === 'claude') return { baseURL: baseURL + '/v1', protocol: 'messages' as const };
  const native = baseURL === official[name] || (name === 'deepseek' && baseURL === official.deepseek + '/v1');
  const protocol: Protocol = native && !legacyChat ? 'responses' : 'chat';
  return { baseURL, protocol };
}
