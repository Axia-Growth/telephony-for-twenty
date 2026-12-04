/**
 * Dialer session tokens.
 *
 * The Twenty Call button cannot run WebRTC itself (front components run in a
 * Web Worker with no RTCPeerConnection), so it embeds the companion's /dialer
 * page in an iframe. That page has no Twenty login: it authenticates with this
 * short-lived HMAC token, minted by POST /api/session/dialer for a verified
 * Twenty member.
 *
 * Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload)).
 */

import { b64url, hmac, safeEqual } from './hmac.js';

export const DIALER_SESSION_TTL_SECS = 10 * 60;

export interface DialerSessionPayload {
  memberId: string;
  workspaceId: string;
  lineId: string;
  personId?: string | null;
  phone?: string | null;
  /** Expiry, epoch seconds. */
  exp: number;
}

export function mintDialerSession(
  payload: Omit<DialerSessionPayload, 'exp'>,
  opts: { secret: string; ttlSecs?: number; now?: () => number },
): { token: string; expiresAt: string } {
  if (!opts.secret) throw new Error('session secret is not configured');
  const nowMs = opts.now?.() ?? Date.now();
  const exp = Math.floor(nowMs / 1000) + (opts.ttlSecs ?? DIALER_SESSION_TTL_SECS);
  const body = b64url(JSON.stringify({ ...payload, exp }));
  return { token: `${body}.${hmac(opts.secret, `dialer.${body}`)}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyDialerSession(
  token: string | null | undefined,
  opts: { secret: string; now?: () => number },
): DialerSessionPayload | null {
  if (!token || !opts.secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!safeEqual(sig, hmac(opts.secret, `dialer.${body}`))) return null;
  let payload: DialerSessionPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as DialerSessionPayload;
  } catch {
    return null;
  }
  const nowSecs = Math.floor((opts.now?.() ?? Date.now()) / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSecs) return null;
  if (typeof payload.memberId !== 'string' || typeof payload.lineId !== 'string') return null;
  return payload;
}
