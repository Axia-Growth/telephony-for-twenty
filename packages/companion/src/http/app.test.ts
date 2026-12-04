import { describe, expect, it } from 'vitest';

import { loadConfig } from '../config.js';
import type { ProviderCallEvent } from '../providers/types.js';
import { signedUrl } from '../recordings/signed-url.js';
import { mintDialerSession } from '../session/dialer-session.js';
import { callEvent } from '../test-support/events.js';
import { makeCallDeps } from '../test-support/fakes.js';
import { LEAD_NUMBER, makeLine, newCall, REP_NUMBER } from '../test-support/fixtures.js';
import type { TwentyAuth } from '../twenty/types.js';
import { makeWav } from '../voicemail/greetings.js';
import { createApp, type AppDeps } from './app.js';

const SECRET = 'k'.repeat(48);
const TWENTY_ORIGIN = 'https://crm.example.com';

function setup() {
  const config = loadConfig(
    { SESSION_SECRET: SECRET, PUBLIC_BASE_URL: 'https://phone.example.com', TWENTY_ORIGINS: TWENTY_ORIGIN, TWENTY_API_URL: TWENTY_ORIGIN },
    { strict: false },
  );
  const callDeps = makeCallDeps();
  const twentyAuth: TwentyAuth = {
    async authenticate(header) {
      if (header === 'Bearer good') return { ok: true, member: { workspaceId: 'ws1', workspaceMemberId: 'member-1', userId: 'u1', email: null } };
      if (header === 'Bearer stranger') return { ok: true, member: { workspaceId: 'ws1', workspaceMemberId: 'member-9', userId: 'u9', email: null } };
      return { ok: false, status: 401, error: 'invalid_token' };
    },
  };
  const smsSent: unknown[] = [];
  const smsEvents: unknown[] = [];
  const deps: AppDeps = {
    ...callDeps,
    config,
    twentyAuth,
    assetsDir: '/nonexistent',
    sms: {
      async send(member, input) {
        smsSent.push({ member, input });
        return { ok: false, status: 403, error: 'blocked_opted_out' };
      },
      async handleEvent(e) {
        smsEvents.push(e);
      },
    },
  };
  const app = createApp(deps);
  const session = (overrides: Partial<{ lineId: string; memberId: string }> = {}) =>
    mintDialerSession({ memberId: 'member-1', workspaceId: 'ws1', lineId: makeLine().id, phone: LEAD_NUMBER, ...overrides }, { secret: SECRET }).token;
  return { app, deps: callDeps, appDeps: deps, smsSent, smsEvents, session };
}

const auth = { Authorization: 'Bearer good', 'Content-Type': 'application/json' };

describe('http app', () => {
  it('serves health', async () => {
    const { app } = setup();
    expect(await (await app.request('/healthz')).json()).toEqual({ ok: true, provider: 'fake' });
  });

  it('answers CORS preflight for Twenty origins and sandboxed (null) origins only', async () => {
    const { app } = setup();
    const ok = await app.request('/api/sms/send', { method: 'OPTIONS', headers: { Origin: TWENTY_ORIGIN } });
    expect(ok.headers.get('access-control-allow-origin')).toBe(TWENTY_ORIGIN);
    const sandboxed = await app.request('/api/sms/send', { method: 'OPTIONS', headers: { Origin: 'null' } });
    expect(sandboxed.headers.get('access-control-allow-origin')).toBe('null');
    const evil = await app.request('/api/sms/send', { method: 'OPTIONS', headers: { Origin: 'https://evil.example.net' } });
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('mints a dialer session for a member with a line, and resolves it', async () => {
    const { app } = setup();
    const res = await app.request('/api/session/dialer', { method: 'POST', headers: auth, body: JSON.stringify({ phone: '212-555-0123' }) });
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    expect(url.startsWith('https://phone.example.com/dialer?session=')).toBe(true);
    const token = new URL(url).searchParams.get('session')!;
    const resolved = await app.request('/api/session/resolve', { headers: { 'X-Dialer-Session': token } });
    expect(await resolved.json()).toMatchObject({ line: { number: REP_NUMBER }, target: { phone: LEAD_NUMBER } });

    expect((await app.request('/api/session/dialer', { method: 'POST', headers: { ...auth, Authorization: 'Bearer stranger' }, body: '{}' })).status).toBe(409);
    expect((await app.request('/api/session/dialer', { method: 'POST', headers: { Authorization: 'Bearer bad' }, body: '{}' })).status).toBe(401);
  });

  it('issues WebRTC tokens only with a valid session for the caller own line', async () => {
    const { app, session } = setup();
    const ok = await app.request('/api/webrtc/token', { method: 'POST', headers: { 'X-Dialer-Session': session() } });
    expect(await ok.json()).toMatchObject({ token: 'fake-token', browserClient: 'fake', callerNumber: REP_NUMBER });
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect((await app.request('/api/webrtc/token', { method: 'POST', headers: { 'X-Dialer-Session': session({ memberId: 'member-9' }) } })).status).toBe(409);
    expect((await app.request('/api/webrtc/token', { method: 'POST', headers: { 'X-Dialer-Session': 'forged.token' } })).status).toBe(401);
    expect((await app.request('/api/webrtc/token', { method: 'POST', headers: auth })).status).toBe(401);
  });

  it('pre-checks browser calls and returns the block reason', async () => {
    const { app, deps, session } = setup();
    const ok = await app.request('/api/calls/check', { method: 'POST', headers: { 'X-Dialer-Session': session(), 'Content-Type': 'application/json' }, body: JSON.stringify({ to: LEAD_NUMBER }) });
    expect(await ok.json()).toEqual({ allowed: true, number: LEAD_NUMBER });
    deps.hours = { allowed: false, reason: 'outside_hours', timeZone: 'America/New_York', localTime: '20:30', nextAllowedAt: '2026-03-03T14:00:00.000Z' };
    const blocked = await app.request('/api/calls/check', { method: 'POST', headers: { 'X-Dialer-Session': session(), 'Content-Type': 'application/json' }, body: JSON.stringify({ to: LEAD_NUMBER }) });
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ allowed: false, error: 'blocked_calling_hours', nextAllowedAt: '2026-03-03T14:00:00.000Z' });
  });

  it('places click-to-call calls and shows call status to the owner only', async () => {
    const { app } = setup();
    const res = await app.request('/api/calls/click-to-call', { method: 'POST', headers: auth, body: JSON.stringify({ to: LEAD_NUMBER }) });
    const { callId } = (await res.json()) as { callId: string };
    expect(callId).toBeTruthy();
    expect(await (await app.request(`/api/calls/${callId}`, { headers: auth })).json()).toMatchObject({ state: 'rep_dialing' });
    expect((await app.request(`/api/calls/${callId}`, { headers: { Authorization: 'Bearer stranger' } })).status).toBe(404);
  });

  it('passes SMS sends through with the verified member', async () => {
    const { app, smsSent } = setup();
    const res = await app.request('/api/sms/send', { method: 'POST', headers: auth, body: JSON.stringify({ to: LEAD_NUMBER, text: 'Hi' }) });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'blocked_opted_out' });
    expect(smsSent).toHaveLength(1);
    expect((await app.request('/api/sms/send', { method: 'POST', headers: auth, body: '{"to":"x"}' })).status).toBe(400);
  });

  it('rejects webhooks with a bad signature and dedupes good ones', async () => {
    const { app, appDeps } = setup();
    const provider = appDeps.provider as unknown as { verifyResult: unknown; parseResult: unknown };
    provider.verifyResult = { ok: false, reason: 'bad signature' };
    expect((await app.request('/webhooks/fake', { method: 'POST', body: '{}' })).status).toBe(401);
    provider.verifyResult = { ok: true };
    provider.parseResult = callEvent('call.hangup', { legId: 'unknown-leg', eventId: 'e-1' }) as ProviderCallEvent;
    expect(await (await app.request('/webhooks/fake', { method: 'POST', body: '{}' })).json()).toMatchObject({ ok: true, status: 'ignored' });
    expect(await (await app.request('/webhooks/fake', { method: 'POST', body: '{}' })).json()).toMatchObject({ duplicate: true });
    expect((await app.request('/webhooks/other', { method: 'POST', body: '{}' })).status).toBe(404);
  });

  it('dispatches sms webhook events', async () => {
    const { app, appDeps, smsEvents } = setup();
    (appDeps.provider as unknown as { parseResult: unknown }).parseResult = {
      type: 'sms', kind: 'sms.received', eventId: 's-1', occurredAt: '2026-03-02T15:00:00Z', providerMessageId: 'pm', from: LEAD_NUMBER, to: REP_NUMBER, text: 'STOP', errorCode: null,
    };
    expect((await app.request('/webhooks/fake', { method: 'POST', body: '{}' })).status).toBe(200);
    expect(smsEvents).toHaveLength(1);
  });

  it('serves recordings only through valid signed URLs', async () => {
    const { app, deps } = setup();
    const call = await deps.store.calls.create(newCall({ recordingKey: 'calls/x.mp3' }));
    await deps.recordings.put('calls/x.mp3', new Uint8Array([1, 2]), 'audio/mpeg');
    const url = new URL(signedUrl('https://phone.example.com', `/api/recordings/${call.id}`, { secret: SECRET, ttlSecs: 60 }));
    const ok = await app.request(`${url.pathname}${url.search}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('audio/mpeg');
    expect((await app.request(`${url.pathname}?exp=${url.searchParams.get('exp')}&sig=bad`)).status).toBe(403);
  });

  it('manages greetings and serves the signed greeting audio', async () => {
    const { app, session } = setup();
    const h = { 'X-Dialer-Session': session() };
    expect(await (await app.request('/api/greeting', { headers: h })).json()).toEqual({ greeting: null });
    const put = await app.request('/api/greeting', { method: 'PUT', headers: { ...h, 'Content-Type': 'audio/wav' }, body: Buffer.from(makeWav(2)) });
    expect(put.status).toBe(200);
    const got = (await (await app.request('/api/greeting', { headers: h })).json()) as { greeting: { audioUrl: string; durationSeconds: number } };
    expect(got.greeting.durationSeconds).toBe(2);
    const audio = new URL(got.greeting.audioUrl);
    expect((await app.request(`${audio.pathname}${audio.search}`)).status).toBe(200);
    expect((await app.request(audio.pathname)).status).toBe(403);
    expect((await app.request('/api/greeting', { method: 'PUT', headers: h, body: 'not a wav' })).status).toBe(400);
    expect((await app.request('/api/greeting', { method: 'DELETE', headers: h })).status).toBe(200);
  });

  it('renders the dialer page with framing + microphone headers, and refuses bad sessions', async () => {
    const { app, session } = setup();
    const res = await app.request(`/dialer?session=${encodeURIComponent(session())}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain(`frame-ancestors 'self' ${TWENTY_ORIGIN}`);
    expect(res.headers.get('permissions-policy')).toBe('microphone=(self)');
    expect(await res.text()).toContain('/assets/dialer.js');
    expect((await app.request('/standby?session=nope')).status).toBe(401);
  });
});
