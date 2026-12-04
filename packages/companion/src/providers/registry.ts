/**
 * Provider registry: picks the adapter named by TELEPHONY_PROVIDER.
 *
 * Supported in v0.1: telnyx. Twilio and Vonage adapters are on the roadmap;
 * to add one, implement ProviderAdapter (src/providers/types.ts) and register
 * it here.
 */

import type { CompanionConfig } from '../config.js';
import { createTelnyxAdapter } from './telnyx/index.js';
import type { ProviderAdapter } from './types.js';

type Factory = (config: CompanionConfig, deps: { fetchImpl?: typeof fetch }) => ProviderAdapter;

const PROVIDERS: Record<string, Factory> = {
  telnyx: (config, deps) => createTelnyxAdapter({ ...config.provider.telnyx, fetchImpl: deps.fetchImpl }),
};

export const SUPPORTED_PROVIDERS = Object.keys(PROVIDERS);
export const ROADMAP_PROVIDERS = ['twilio', 'vonage'];

export function createProvider(config: CompanionConfig, deps: { fetchImpl?: typeof fetch } = {}): ProviderAdapter {
  const id = config.provider.id.trim().toLowerCase();
  const factory = PROVIDERS[id];
  if (!factory) {
    throw new Error(
      `Unknown TELEPHONY_PROVIDER "${config.provider.id}". Supported: ${SUPPORTED_PROVIDERS.join(', ')}. ` +
        `${ROADMAP_PROVIDERS.join(' and ')} adapters are on the roadmap (contributions welcome).`,
    );
  }
  return factory(config, deps);
}
