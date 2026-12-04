import { describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../config.js';
import type { OptOut } from '../domain/types.js';
import { composeChecks, createDoNotContact, createHttpDncCheck, createOptOutCheck, failClosed } from './do-not-contact.js';
import type { DoNotContactCheck } from './types.js';

const NUMBER = '+12125550100';

function optOutStore(entries: Record<string, Omit<OptOut, 'number' | 'createdAt'>> = {}) {
  const map = new Map<string, OptOut>(
    Object.entries(entries).map(([number, e]) => [number, { number, createdAt: '2026-01-01T00:00:00Z', ...e }]),
  );
  return {
    optOuts: {
      get: async (n: string) => map.get(n) ?? null,
      add: async (o: Omit<OptOut, 'createdAt'>) => {
        const v = { ...o, createdAt: 'now' };
        map.set(o.number, v);
        return v;
      },
      remove: async (n: string) => void map.delete(n),
    },
  };
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('failClosed', () => {
  it('blocks when the check throws', async () => {
    const c = failClosed({ name: 'boom', check: async () => { throw new Error('db down'); } }, { timeoutMs: 100 });
    expect(await c.check({ number: NUMBER, channel: 'call' })).toMatchObject({ allowed: false, reason: 'check_failed' });
  });

  it('blocks when the check throws synchronously', async () => {
    const c = failClosed({ name: 'sync', check: () => { throw new Error('nope'); } }, { timeoutMs: 100 });
    expect(await c.check({ number: NUMBER, channel: 'call' })).toMatchObject({ allowed: false, reason: 'check_failed' });
  });

  it('blocks when the check times out', async () => {
    const c = failClosed({ name: 'slow', check: () => new Promise(() => {}) }, { timeoutMs: 20 });
    const d = await c.check({ number: NUMBER, channel: 'sms' });
    expect(d).toMatchObject({ allowed: false, reason: 'check_failed' });
    if (!d.allowed) expect(d.detail).toMatch(/timed out/);
  });

  it('blocks on a malformed result', async () => {
    const c = failClosed({ name: 'odd', check: async () => ({ allowed: 'yes' }) as never }, { timeoutMs: 100 });
    expect(await c.check({ number: NUMBER, channel: 'sms' })).toMatchObject({ allowed: false, reason: 'check_failed' });
  });

  it('passes through a clean allow', async () => {
    const c = failClosed({ name: 'ok', check: async () => ({ allowed: true }) }, { timeoutMs: 100 });
    expect(await c.check({ number: NUMBER, channel: 'sms' })).toEqual({ allowed: true });
  });
});

describe('createOptOutCheck', () => {
  it('blocks an SMS opt-out for texts but not for calls', async () => {
    const c = createOptOutCheck(optOutStore({ [NUMBER]: { channel: 'sms', source: 'keyword' } }));
    expect(await c.check({ number: NUMBER, channel: 'sms' })).toMatchObject({ allowed: false, reason: 'opted_out' });
    expect(await c.check({ number: NUMBER, channel: 'call' })).toEqual({ allowed: true });
  });

  it('blocks an "all" opt-out on every channel', async () => {
    const c = createOptOutCheck(optOutStore({ [NUMBER]: { channel: 'all', source: 'manual' } }));
    expect(await c.check({ number: NUMBER, channel: 'call' })).toMatchObject({ allowed: false, reason: 'opted_out' });
  });
});

describe('createHttpDncCheck', () => {
  it('posts the query with the bearer token and maps a block to "listed"', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { allowed: false, reason: 'national registry' }));
    const c = createHttpDncCheck({ url: 'https://dnc.example.com/check', token: 'test-token', timeoutMs: 500, fetchImpl });
    expect(await c.check({ number: NUMBER, channel: 'call', personId: 'p1' })).toEqual({
      allowed: false,
      reason: 'listed',
      detail: 'national registry',
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://dnc.example.com/check');
    expect(JSON.parse(String(init.body))).toEqual({ number: NUMBER, channel: 'call', personId: 'p1' });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-token');
  });

  it.each([
    ['a 500', () => jsonResponse(500, { allowed: true })],
    ['invalid JSON', () => jsonResponse(200, 'not json')],
    ['a body without "allowed"', () => jsonResponse(200, { ok: true })],
  ])('is blocked by failClosed on %s', async (_label, respond) => {
    const c = failClosed(
      createHttpDncCheck({ url: 'https://dnc.example.com/check', token: null, timeoutMs: 500, fetchImpl: async () => respond() }),
      { timeoutMs: 1000 },
    );
    expect(await c.check({ number: NUMBER, channel: 'sms' })).toMatchObject({ allowed: false, reason: 'check_failed' });
  });

  it('is blocked by failClosed when the network fails', async () => {
    const c = failClosed(
      createHttpDncCheck({
        url: 'https://dnc.example.com/check',
        token: null,
        timeoutMs: 500,
        fetchImpl: async () => { throw new TypeError('fetch failed'); },
      }),
      { timeoutMs: 1000 },
    );
    expect(await c.check({ number: NUMBER, channel: 'sms' })).toMatchObject({ allowed: false, reason: 'check_failed' });
  });
});

describe('composeChecks', () => {
  const allow: DoNotContactCheck = { name: 'allow', check: async () => ({ allowed: true }) };
  const block: DoNotContactCheck = { name: 'block', check: async () => ({ allowed: false, reason: 'listed' }) };

  it('returns the first block and stops', async () => {
    const after = vi.fn(async () => ({ allowed: true as const }));
    const c = composeChecks([allow, block, { name: 'after', check: after }]);
    expect(await c.check({ number: NUMBER, channel: 'call' })).toEqual({ allowed: false, reason: 'listed' });
    expect(after).not.toHaveBeenCalled();
  });

  it('allows when every check allows', async () => {
    expect(await composeChecks([allow, allow]).check({ number: NUMBER, channel: 'call' })).toEqual({ allowed: true });
  });
});

describe('createDoNotContact', () => {
  const base = { TWENTY_ORIGINS: 'https://crm.example.com' };

  it('uses the opt-out list when no endpoint is configured', async () => {
    const c = createDoNotContact(loadConfig(base, { strict: false }), optOutStore({ [NUMBER]: { channel: 'all', source: 'manual' } }));
    expect(await c.check({ number: NUMBER, channel: 'call' })).toMatchObject({ allowed: false, reason: 'opted_out' });
    expect(await c.check({ number: '+12125550101', channel: 'call' })).toEqual({ allowed: true });
  });

  it('fails closed when the configured endpoint is down', async () => {
    const config = loadConfig({ ...base, DNC_CHECK_URL: 'https://dnc.example.com/check', DNC_CHECK_TIMEOUT_MS: '200' }, { strict: false });
    const c = createDoNotContact(config, optOutStore(), { fetchImpl: async () => jsonResponse(503, {}) });
    expect(await c.check({ number: NUMBER, channel: 'call' })).toMatchObject({ allowed: false, reason: 'check_failed' });
  });

  it('fails closed when the opt-out store throws', async () => {
    const store = { optOuts: { get: async () => { throw new Error('db down'); }, add: async () => { throw new Error(); }, remove: async () => {} } };
    const c = createDoNotContact(loadConfig(base, { strict: false }), store as never);
    expect(await c.check({ number: NUMBER, channel: 'sms' })).toMatchObject({ allowed: false, reason: 'check_failed' });
  });
});
