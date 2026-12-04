/**
 * Short-lived signed URLs for audio the companion serves (recordings,
 * voicemails, greetings). The URL carries `exp` (epoch seconds) and `sig`
 * (HMAC-SHA256 over "<path>.<exp>"); nothing else grants access.
 */

import { hmac, safeEqual } from '../session/hmac.js';

export function signPath(path: string, opts: { secret: string; ttlSecs: number; now?: () => number }): { exp: number; sig: string } {
  const exp = Math.floor((opts.now?.() ?? Date.now()) / 1000) + opts.ttlSecs;
  return { exp, sig: hmac(opts.secret, `audio.${path}.${exp}`) };
}

export function signedUrl(baseUrl: string, path: string, opts: { secret: string; ttlSecs: number; now?: () => number }): string {
  const { exp, sig } = signPath(path, opts);
  return `${baseUrl.replace(/\/+$/, '')}${path}?exp=${exp}&sig=${sig}`;
}

export function verifySignedPath(
  path: string,
  exp: string | null | undefined,
  sig: string | null | undefined,
  opts: { secret: string; now?: () => number },
): boolean {
  if (!exp || !sig || !/^\d+$/.test(exp)) return false;
  if (Number(exp) <= Math.floor((opts.now?.() ?? Date.now()) / 1000)) return false;
  return safeEqual(sig, hmac(opts.secret, `audio.${path}.${exp}`));
}
