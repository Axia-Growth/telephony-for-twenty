/**
 * Provider contract suite: the behaviour every ProviderAdapter must have,
 * written once and run against each adapter with a fake HTTP layer.
 *
 * Usage (in src/providers/<id>/<id>.test.ts):
 *
 *   providerContractSuite('telnyx', () => ({ adapter, fetchCalls, signWebhook, ... }));
 *
 * `make()` is called before every test. The fake fetch behind the adapter must
 * answer the vendor's endpoints with success responses, record each request
 * in `fetchCalls`, and fail the next request with the given status when
 * `failNextRequest(status)` is called.
 */

import { describe, expect, it } from 'vitest';

import type { PhoneLine } from '../domain/types.js';
import { ProviderError, type ProviderAdapter } from './types.js';

export interface ProviderContractFixture {
  adapter: ProviderAdapter;
  fetchCalls: Array<{ url: string; init?: RequestInit }>;
  /** Headers that make `rawBody` pass `adapter.webhooks.verify`. */
  signWebhook(rawBody: string): Record<string, string>;
  /** A fully provisioned line (number + browser credential refs). */
  sampleLine?: PhoneLine;
  /** Make the next HTTP request fail with this status. */
  failNextRequest?(status: number): void;
  /** Raw webhook bodies the adapter must normalize. */
  sampleWebhooks?: { callAnswered?: string; smsReceived?: string };
  /** A credential value that must never appear in errors or URLs. */
  secret?: string;
}

export function providerContractSuite(name: string, make: () => ProviderContractFixture): void {
  describe(`provider contract: ${name}`, () => {
    it('exposes every capability group', () => {
      const { adapter } = make();
      expect(adapter.id).toBe(name);
      expect(adapter.displayName.length).toBeGreaterThan(0);
      for (const fn of ['dial', 'answer', 'hangup', 'bridge', 'speak', 'playAudio', 'gather', 'startRecording', 'stopRecording', 'transfer', 'sendDtmf'] as const) {
        expect(typeof adapter.calls[fn]).toBe('function');
      }
      expect(typeof adapter.webrtc.issueClientToken).toBe('function');
      expect(typeof adapter.webrtc.browserDialTarget).toBe('function');
      expect(typeof adapter.sms.send).toBe('function');
      expect(typeof adapter.recordings.download).toBe('function');
      expect(typeof adapter.webhooks.verify).toBe('function');
      expect(typeof adapter.webhooks.parse).toBe('function');
      for (const fn of ['searchAvailable', 'purchase', 'attachExisting', 'release', 'createBrowserCredential'] as const) {
        expect(typeof adapter.numbers[fn]).toBe('function');
      }
    });

    describe('webhooks', () => {
      const body = JSON.stringify({ hello: 'world' });

      it('accepts a correctly signed body', async () => {
        const f = make();
        expect(await f.adapter.webhooks.verify({ rawBody: body, headers: f.signWebhook(body), url: 'https://companion.example.com/webhooks/x' })).toEqual({ ok: true });
      });

      it('rejects a tampered body', async () => {
        const f = make();
        const headers = f.signWebhook(body);
        const res = await f.adapter.webhooks.verify({ rawBody: `${body} `, headers, url: 'https://companion.example.com/webhooks/x' });
        expect(res.ok).toBe(false);
      });

      it('rejects a request without signature headers', async () => {
        const f = make();
        expect((await f.adapter.webhooks.verify({ rawBody: body, headers: {}, url: 'https://companion.example.com/webhooks/x' })).ok).toBe(false);
      });

      it('returns null (never throws) for unparseable or unknown payloads', () => {
        const { adapter } = make();
        expect(adapter.webhooks.parse('not json')).toBeNull();
        expect(adapter.webhooks.parse('{}')).toBeNull();
        expect(adapter.webhooks.parse('null')).toBeNull();
        expect(adapter.webhooks.parse('[]')).toBeNull();
      });

      it('normalizes sample events', () => {
        const f = make();
        if (f.sampleWebhooks?.callAnswered) {
          const e = f.adapter.webhooks.parse(f.sampleWebhooks.callAnswered);
          expect(e).toMatchObject({ type: 'call', kind: 'call.answered' });
          expect(e?.eventId).toBeTruthy();
        }
        if (f.sampleWebhooks?.smsReceived) {
          const e = f.adapter.webhooks.parse(f.sampleWebhooks.smsReceived);
          expect(e).toMatchObject({ type: 'sms', kind: 'sms.received' });
        }
      });
    });

    describe('calls', () => {
      it('dials and returns a leg id with one HTTP request', async () => {
        const f = make();
        if (!f.sampleLine) return;
        const before = f.fetchCalls.length;
        const res = await f.adapter.calls.dial({
          from: f.sampleLine.number,
          to: '+12125550100',
          line: f.sampleLine,
          correlation: { callId: 'call-1', leg: 'prospect' },
        });
        expect(res.legId).toBeTruthy();
        expect(f.fetchCalls.length - before).toBe(1);
      });

      it('wraps vendor HTTP errors in ProviderError without leaking credentials', async () => {
        const f = make();
        if (!f.failNextRequest) return;
        f.failNextRequest(500);
        const err = await f.adapter.calls.hangup('leg-1').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ProviderError);
        expect((err as ProviderError).provider).toBe(name);
        expect((err as ProviderError).status).toBe(500);
        if (f.secret) expect(String((err as Error).message)).not.toContain(f.secret);
      });

      it('never puts credentials in request URLs', async () => {
        const f = make();
        await f.adapter.calls.speak('leg-1', 'hello');
        if (f.secret) for (const c of f.fetchCalls) expect(c.url).not.toContain(f.secret);
      });
    });

    describe('webrtc', () => {
      it('issues a client token with a future expiry for a provisioned line', async () => {
        const f = make();
        if (!f.sampleLine) return;
        const t = await f.adapter.webrtc.issueClientToken(f.sampleLine);
        expect(t.token).toBeTruthy();
        expect(t.browserClient).toBeTruthy();
        expect(Date.parse(t.expiresAt)).toBeGreaterThan(Date.now() - 60_000);
        expect(f.adapter.webrtc.browserDialTarget(f.sampleLine)).toBeTruthy();
      });

      it('refuses a line without a browser credential', async () => {
        const f = make();
        if (!f.sampleLine) return;
        const bare = { ...f.sampleLine, providerRefs: {} };
        await expect(f.adapter.webrtc.issueClientToken(bare)).rejects.toBeInstanceOf(ProviderError);
        expect(f.adapter.webrtc.browserDialTarget(bare)).toBeNull();
      });
    });

    describe('sms', () => {
      it('sends and returns the provider message id', async () => {
        const f = make();
        if (!f.sampleLine) return;
        const res = await f.adapter.sms.send({ from: f.sampleLine.number, to: '+12125550100', text: 'Hi', line: f.sampleLine });
        expect(res.providerMessageId).toBeTruthy();
        expect(['queued', 'sent']).toContain(res.status);
      });
    });

    describe('numbers', () => {
      it('searches available numbers', async () => {
        const f = make();
        const list = await f.adapter.numbers.searchAvailable({ country: 'US', areaCode: '212', limit: 2 });
        expect(Array.isArray(list)).toBe(true);
        for (const n of list) expect(n.number).toMatch(/^\+\d{8,15}$/);
      });

      it('creates a browser credential and returns refs', async () => {
        const f = make();
        if (!f.sampleLine) return;
        const refs = await f.adapter.numbers.createBrowserCredential(f.sampleLine);
        expect(Object.keys(refs).length).toBeGreaterThan(0);
      });
    });
  });
}
