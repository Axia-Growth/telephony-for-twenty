// The front components' Twenty application access token, shared by every
// Twenty REST read and every companion call.
//
// - freshToken() refreshes from the host BEFORE the JWT's `exp`, so a normal
//   session never sends an expired token.
// - authFetch() adds the bearer and, on a 401, refreshes once and retries once.
// - rest.get() is the Twenty REST reader every component shares.
//
// Never logs, returns in an error, or stringifies a token value.
// Self-contained (no `src/` imports) so `node --test` can load it directly.

export const ACCESS_TOKEN_ENV = 'TWENTY_APP_ACCESS_TOKEN';
export const API_URL_ENV = 'TWENTY_API_URL';
/** Refresh this long before the token's `exp` (app tokens live ~30 minutes). */
export const REFRESH_SKEW_MS = 3 * 60 * 1000;

type Env = Record<string, string | undefined>;

export type AppAuthDeps = {
  env: () => Env;
  /** The host's requestAccessTokenRefresh, or null outside a front component. */
  refreshFromHost: () => Promise<string | null | undefined> | null | undefined;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  now: () => number;
};

/** A request failed with an HTTP status (after the 401 retry). */
export class AppAuthError extends Error {
  readonly status: number;
  readonly path: string;
  readonly body: unknown;
  constructor(message: string, status: number, path: string, body?: unknown) {
    super(message);
    this.name = 'AppAuthError';
    this.status = status;
    this.path = path;
    this.body = body;
  }
}

/** True for a 401 that survived refresh + retry: the session is gone, stop polling. */
export const isAuthExpiredError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 401;

const base64UrlDecode = (part: string): string | null => {
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    return typeof atob === 'function' ? atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)) : null;
  } catch {
    return null;
  }
};

/** The JWT's `exp` in epoch ms, or null if it is not a decodable JWT. Unverified decode. */
export const tokenExpiresAt = (token: string | null | undefined): number | null => {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const json = base64UrlDecode(parts[1]);
  if (!json) return null;
  try {
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
};

export const buildUrl = (baseUrl: string, path: string, query?: Record<string, unknown>): string => {
  const url = /^https?:\/\//i.test(path)
    ? path
    : `${baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? '' : '/'}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) params.append(k, String(v));
  const qs = params.toString();
  return qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url;
};

/** Path only: never put a query string (filters, ids) into an error message. */
const pathOf = (url: string): string => url.split(/[?#]/)[0];

export const createAppAuth = (deps: AppAuthDeps) => {
  let inflight: Promise<string | null> | null = null;
  const currentToken = (): string | null => deps.env()[ACCESS_TOKEN_ENV] || null;

  /** Single-flight host refresh. */
  const refresh = (): Promise<string | null> => {
    inflight ??= (async () => {
      try {
        const token = await deps.refreshFromHost();
        if (typeof token !== 'string' || token.length === 0) return null;
        deps.env()[ACCESS_TOKEN_ENV] = token;
        return token;
      } catch {
        return null;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  const freshToken = async (): Promise<string | null> => {
    const token = currentToken();
    const exp = tokenExpiresAt(token);
    if (token && (exp === null || exp - deps.now() >= REFRESH_SKEW_MS)) return token;
    return (await refresh()) ?? token;
  };

  const authFetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const send = (token: string | null) => {
      const headers = new Headers(init.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return deps.fetch(url, { ...init, headers });
    };
    const sent = await freshToken();
    const response = await send(sent);
    if (response.status !== 401) return response;
    const next = (await refresh()) ?? currentToken();
    if (!next || next === sent) return response;
    return send(next);
  };

  const get = async <T>(path: string, query?: Record<string, unknown>): Promise<T> => {
    const baseUrl = deps.env()[API_URL_ENV];
    if (!baseUrl && !/^https?:\/\//i.test(path)) throw new AppAuthError(`Missing ${API_URL_ENV}`, 0, path);
    const url = buildUrl(baseUrl ?? '', path, query);
    const response = await authFetch(url, { method: 'GET' });
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text.trim() ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }
    if (!response.ok) {
      const where = pathOf(url);
      throw new AppAuthError(
        response.status === 401
          ? 'Your session expired. Reload the page to keep loading.'
          : `Request to ${where} failed with status ${response.status}`,
        response.status,
        where,
        parsed,
      );
    }
    return parsed as T;
  };

  return { currentToken, refresh, freshToken, authFetch, rest: { get } };
};

export type AppAuth = ReturnType<typeof createAppAuth>;

type HostApi = { requestAccessTokenRefresh?: () => Promise<string> };

const runtimeEnv = (): Env => {
  const g = globalThis as { process?: { env?: Env } };
  g.process ??= { env: {} };
  g.process.env ??= {};
  return g.process.env;
};

/** The app-wide instance: one token shared by every reader and companion call. */
export const appAuth: AppAuth = createAppAuth({
  env: runtimeEnv,
  refreshFromHost: () =>
    (globalThis as { frontComponentHostCommunicationApi?: HostApi }).frontComponentHostCommunicationApi
      ?.requestAccessTokenRefresh?.() ?? null,
  fetch: (url, init) => globalThis.fetch(url, init),
  now: () => Date.now(),
});
