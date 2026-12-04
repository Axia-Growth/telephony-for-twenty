/**
 * Do-not-contact checks. Every outbound call and text passes through
 * `createDoNotContact()`, which composes:
 *   1. the local opt-out list (STOP replies, manual opt-outs) from the store;
 *   2. optionally, an HTTP endpoint you run (DNC_CHECK_URL) that consults your
 *      own suppression lists / registries. Contract: docs/compliance.md.
 *
 * The composite is wrapped in `failClosed()`: if any check throws, times out
 * or returns garbage, the contact is BLOCKED with reason "check_failed".
 */

import type { CompanionConfig } from '../config.js';
import type { Store } from '../store/types.js';
import type { DoNotContactCheck, DoNotContactDecision, DoNotContactQuery } from './types.js';

const BLOCK_FAILED = (detail: string): DoNotContactDecision => ({ allowed: false, reason: 'check_failed', detail });

function isDecision(value: unknown): value is DoNotContactDecision {
  if (!value || typeof value !== 'object') return false;
  const v = value as { allowed?: unknown; reason?: unknown };
  if (v.allowed === true) return true;
  return v.allowed === false && (v.reason === 'listed' || v.reason === 'opted_out' || v.reason === 'check_failed');
}

/**
 * Wrap a check so an error, a timeout or a malformed result blocks the contact.
 */
export function failClosed(check: DoNotContactCheck, opts: { timeoutMs: number }): DoNotContactCheck {
  return {
    name: `failClosed(${check.name})`,
    async check(query: DoNotContactQuery): Promise<DoNotContactDecision> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<DoNotContactDecision>((resolve) => {
        timer = setTimeout(() => resolve(BLOCK_FAILED(`${check.name} timed out after ${opts.timeoutMs} ms`)), opts.timeoutMs);
      });
      try {
        const result = await Promise.race([
          Promise.resolve()
            .then(() => check.check(query))
            .catch((err: unknown) => BLOCK_FAILED(`${check.name} failed: ${err instanceof Error ? err.message : String(err)}`)),
          timeout,
        ]);
        return isDecision(result) ? result : BLOCK_FAILED(`${check.name} returned an invalid result`);
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

/** Blocks numbers on the local opt-out list. An SMS-only opt-out does not block calls. */
export function createOptOutCheck(store: Pick<Store, 'optOuts'>): DoNotContactCheck {
  return {
    name: 'opt-out-list',
    async check(query) {
      const optOut = await store.optOuts.get(query.number);
      if (!optOut) return { allowed: true };
      if (optOut.channel === 'all' || optOut.channel === query.channel) {
        return { allowed: false, reason: 'opted_out', detail: `opted out (${optOut.source})` };
      }
      return { allowed: true };
    },
  };
}

/**
 * Calls an HTTP endpoint you operate:
 *   POST <url>  { number, channel, personId }  (Authorization: Bearer <token> when set)
 *   200        { allowed: true } | { allowed: false, reason?: string }
 * Any non-2xx status or unexpected body throws, so `failClosed` blocks.
 */
export function createHttpDncCheck(opts: {
  url: string;
  token: string | null;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}): DoNotContactCheck {
  const fetchImpl = opts.fetchImpl ?? fetch;
  return {
    name: 'http-dnc',
    async check(query) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
      if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
      const res = await fetchImpl(opts.url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ number: query.number, channel: query.channel, personId: query.personId ?? null }),
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      if (!res.ok) throw new Error(`do-not-contact endpoint returned HTTP ${res.status}`);
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new Error('do-not-contact endpoint returned invalid JSON');
      }
      const allowed = (body as { allowed?: unknown } | null)?.allowed;
      if (allowed === true) return { allowed: true };
      if (allowed === false) {
        const reason = (body as { reason?: unknown }).reason;
        return { allowed: false, reason: 'listed', detail: typeof reason === 'string' ? reason.slice(0, 200) : undefined };
      }
      throw new Error('do-not-contact endpoint response has no boolean "allowed"');
    },
  };
}

/** Run checks in order; the first block wins. Errors propagate (wrap with failClosed). */
export function composeChecks(checks: DoNotContactCheck[]): DoNotContactCheck {
  return {
    name: checks.map((c) => c.name).join('+') || 'none',
    async check(query) {
      for (const c of checks) {
        const decision = await c.check(query);
        if (!isDecision(decision)) throw new Error(`${c.name} returned an invalid result`);
        if (!decision.allowed) return decision;
      }
      return { allowed: true };
    },
  };
}

/** The production check: opt-out list (+ HTTP endpoint when configured), failing closed. */
export function createDoNotContact(
  config: CompanionConfig,
  store: Pick<Store, 'optOuts'>,
  deps: { fetchImpl?: typeof fetch } = {},
): DoNotContactCheck {
  const checks: DoNotContactCheck[] = [createOptOutCheck(store)];
  const { dncUrl, dncToken, dncTimeoutMs } = config.compliance;
  if (dncUrl) checks.push(createHttpDncCheck({ url: dncUrl, token: dncToken, timeoutMs: dncTimeoutMs, fetchImpl: deps.fetchImpl }));
  // The outer timeout leaves headroom for the opt-out lookup on top of the HTTP timeout.
  return failClosed(composeChecks(checks), { timeoutMs: dncTimeoutMs + 1000 });
}
