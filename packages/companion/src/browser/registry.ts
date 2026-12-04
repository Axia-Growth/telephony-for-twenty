import type { ClientFactory } from './client.js';
import { createTelnyxClient } from './telnyx-client.js';

/** Browser client per provider id (matches WebRtcToken.browserClient). */
export const BROWSER_CLIENTS: Record<string, ClientFactory> = {
  telnyx: createTelnyxClient,
};
