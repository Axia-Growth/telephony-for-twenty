/**
 * Verify a Twenty application access token sent by the Twenty app's front
 * components (`Authorization: Bearer <TWENTY_APP_ACCESS_TOKEN>`).
 *
 * Twenty mints these per user (claims include `type: APPLICATION_ACCESS`,
 * `applicationId`, `workspaceId`, `userWorkspaceId`, `userId`). Twenty
 * publishes no public keys, so the token is verified the robust way: ask OUR
 * configured Twenty server (never a caller-supplied URL) who it belongs to.
 * A 200 with a workspace member proves it; the claims are then pinned to the
 * expected workspace / application when configured.
 *
 * The token is a bearer credential: never log it. Verified tokens are cached
 * by SHA-256 hash for two minutes so status polling stays cheap.
 */

import { createHash } from 'node:crypto';

import type { TwentyAuth, TwentyMember } from './types.js';

export const AUTH_CACHE_TTL_MS = 2 * 60 * 1000;
const CURRENT_USER_QUERY = '{ currentUser { id email workspaceMember { id } currentWorkspace { id } } }';

export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m ? m[1] : null;
}

/** Decode (not verify) a JWT payload. Only trusted after Twenty accepts the token. */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const v = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export interface TwentyAuthOptions {
  apiUrl: string;
  expectedWorkspaceId?: string | null;
  expectedApplicationId?: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export function createTwentyAuth(opts: TwentyAuthOptions): TwentyAuth {
  const cache = new Map<string, { member: TwentyMember; expiresAt: number }>();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = () => opts.now?.() ?? Date.now();

  return {
    async authenticate(authorization) {
      const token = bearerToken(authorization);
      if (!token) return { ok: false, status: 401, error: 'missing_token' };
      const claims = decodeJwtPayload(token);
      if (!claims) return { ok: false, status: 401, error: 'invalid_token' };
      if (claims.type !== 'APPLICATION_ACCESS') return { ok: false, status: 401, error: 'invalid_token' };
      if (opts.expectedWorkspaceId && claims.workspaceId !== opts.expectedWorkspaceId) {
        return { ok: false, status: 403, error: 'wrong_workspace' };
      }
      if (opts.expectedApplicationId && claims.applicationId !== opts.expectedApplicationId) {
        return { ok: false, status: 403, error: 'wrong_application' };
      }

      const key = createHash('sha256').update(token).digest('hex');
      const hit = cache.get(key);
      if (hit && hit.expiresAt > now()) return { ok: true, member: hit.member };

      let res: Response;
      try {
        res = await fetchImpl(`${opts.apiUrl.replace(/\/+$/, '')}/metadata`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: CURRENT_USER_QUERY }),
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        return { ok: false, status: 503, error: 'twenty_unreachable' };
      }
      if (res.status >= 500) return { ok: false, status: 503, error: 'twenty_unreachable' };
      const body = (await res.json().catch(() => null)) as {
        data?: { currentUser?: { id?: string; email?: string; workspaceMember?: { id?: string }; currentWorkspace?: { id?: string } } };
        errors?: unknown[];
      } | null;
      const user = body?.data?.currentUser;
      if (!res.ok || !user || (body?.errors && body.errors.length > 0)) return { ok: false, status: 401, error: 'invalid_token' };
      const workspaceId = user.currentWorkspace?.id;
      const workspaceMemberId = user.workspaceMember?.id;
      if (!workspaceId || !workspaceMemberId) return { ok: false, status: 403, error: 'forbidden' };
      if (claims.workspaceId && claims.workspaceId !== workspaceId) return { ok: false, status: 403, error: 'wrong_workspace' };

      const member: TwentyMember = { workspaceId, workspaceMemberId, userId: String(user.id ?? ''), email: user.email ?? null };
      cache.set(key, { member, expiresAt: now() + AUTH_CACHE_TTL_MS });
      return { ok: true, member };
    },
  };
}
