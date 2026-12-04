import { getApplicationVariable } from 'twenty-sdk/front-component';

import { COMPANION_BASE_URL_VARIABLE_NAME, DEFAULT_COMPANION_BASE_URL } from 'src/constants/app';
import { appAuth } from 'src/shared/app-auth';
import { describeCompanionError, type CompanionErrorBody, type Precheck } from 'src/shared/companion-errors';

export type { Precheck } from 'src/shared/companion-errors';

// Calls to the self-hosted companion, authenticated with the app token.

export const companionBaseUrl = (): string =>
  (getApplicationVariable(COMPANION_BASE_URL_VARIABLE_NAME) || DEFAULT_COMPANION_BASE_URL).replace(/\/+$/, '');

export type CompanionResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string; code?: string };

export const companionRequest = async <T>(
  method: 'GET' | 'POST',
  path: string,
  options: { body?: unknown; query?: Record<string, string | null | undefined>; fallback: string },
): Promise<CompanionResult<T>> => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(options.query ?? {})) if (v) params.set(k, v);
  const qs = params.toString();
  const url = `${companionBaseUrl()}${path}${qs ? `?${qs}` : ''}`;
  let response: Response;
  try {
    response = await appAuth.authFetch(url, {
      method,
      headers: options.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    return { ok: false, status: 0, message: describeCompanionError(0, null, options.fallback) };
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const err = (body ?? {}) as CompanionErrorBody;
    return {
      ok: false,
      status: response.status,
      code: err.error,
      message: describeCompanionError(response.status, err, options.fallback),
    };
  }
  return { ok: true, data: body as T };
};

export const fetchPrecheck = (personId: string | null, channel: 'call' | 'sms') =>
  companionRequest<Precheck>('GET', '/api/precheck', {
    query: { personId, channel },
    fallback: "Couldn't check calling rules",
  });

export const mintDialerSession = (personId: string | null, phone?: string | null) =>
  companionRequest<{ url: string; expiresAt: string }>('POST', '/api/session/dialer', {
    body: { personId, phone: phone ?? undefined },
    fallback: "Couldn't open the dialer",
  });

export const sendText = (input: { personId: string | null; to: string; text: string }) =>
  companionRequest<{ message: unknown }>('POST', '/api/sms/send', {
    body: input,
    fallback: "Couldn't send the text",
  });
