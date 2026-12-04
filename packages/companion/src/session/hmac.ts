/** Shared HMAC helpers (base64url, timing-safe compare). */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const b64url = (buf: Buffer | string): string => Buffer.from(buf).toString('base64url');

export function hmac(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
