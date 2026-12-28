import { z } from 'zod';
import { getModelCapabilities, requireCapabilities, type ProviderName, type ProviderOptions } from './providers/factory.js';

// Do not spread an untrusted request into provider settings. In particular, the
// transport, eligibility evidence and evaluation switches are local only.
export const modelRequest = z.object({
  apiKey: z.string().trim().min(1),
  baseURL: z.string().trim().optional().transform(value => value || undefined),
  model: z.string().trim().optional(),
  protocol: z.enum(['responses', 'chat', 'messages']).optional(),
  stream: z.boolean().default(true),
  vision: z.boolean().default(false),
  reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  maxOutputTokens: z.int().positive().optional(),
});

export function eligibility(name: ProviderName, options: ProviderOptions) {
  const facts = getModelCapabilities(name, options);
  const required = [facts.reasoning, facts.tools];
  if (options.vision) required.push(facts.vision);
  if (options.stream) required.push(facts.stream);
  if (required.includes(false)) return 'modelUnsupported';
  if (required.includes(undefined)) return 'modelUnverified';
  requireCapabilities(name, options);
}
