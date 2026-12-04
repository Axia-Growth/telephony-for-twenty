/**
 * The ONLY place that talks HTTP to the Telnyx v2 API.
 * Never puts the API key in an error message, log line or URL.
 */

import { ProviderError } from '../types.js';

export interface TelnyxHttpOptions {
  apiKey: string;
  apiBaseUrl: string;
  fetchImpl: typeof fetch;
}

export type TelnyxHttp = <T = unknown>(
  op: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: Record<string, unknown>,
) => Promise<T>;

export function createTelnyxHttp(opts: TelnyxHttpOptions): TelnyxHttp {
  const base = opts.apiBaseUrl.replace(/\/+$/, '');
  return async function telnyx<T>(op: string, method: string, path: string, body?: Record<string, unknown>): Promise<T> {
    if (!opts.apiKey) throw new ProviderError(`Telnyx ${op}: TELNYX_API_KEY is not configured`, 'telnyx', null, 'not_configured');
    let res: Response;
    try {
      res = await opts.fetchImpl(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new ProviderError(
        `Telnyx ${op}: network error (${err instanceof Error ? err.name : 'unknown'})`,
        'telnyx',
        null,
        'network_error',
      );
    }
    const text = await res.text();
    if (!res.ok) {
      let code: string | null = null;
      let title = '';
      try {
        const parsed = JSON.parse(text) as { errors?: Array<{ code?: string | number; title?: string }> };
        const first = parsed.errors?.[0];
        if (first?.code !== undefined) code = String(first.code);
        if (first?.title) title = `: ${String(first.title).slice(0, 200)}`;
      } catch {
        /* non-JSON error body: report the status only */
      }
      throw new ProviderError(`Telnyx ${op} failed with HTTP ${res.status}${title}`, 'telnyx', res.status, code);
    }
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      // Some endpoints (e.g. the WebRTC token) return a bare string.
      return text as unknown as T;
    }
  } as TelnyxHttp;
}
