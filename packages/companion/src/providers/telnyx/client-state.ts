/**
 * Telnyx echoes `client_state` (base64, max 4 KB) on every event of a leg.
 * We put the companion's LegCorrelation there as base64 JSON.
 */

import type { LegCorrelation } from '../types.js';

const LEGS = new Set<LegCorrelation['leg']>(['rep', 'prospect', 'browser']);

export function encodeClientState(c: LegCorrelation): string {
  return Buffer.from(JSON.stringify({ callId: c.callId, leg: c.leg }), 'utf8').toString('base64');
}

export function decodeClientState(raw: unknown): LegCorrelation | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as { callId?: unknown; leg?: unknown };
    if (typeof parsed.callId !== 'string' || !parsed.callId) return null;
    if (typeof parsed.leg !== 'string' || !LEGS.has(parsed.leg as LegCorrelation['leg'])) return null;
    return { callId: parsed.callId, leg: parsed.leg as LegCorrelation['leg'] };
  } catch {
    return null;
  }
}
