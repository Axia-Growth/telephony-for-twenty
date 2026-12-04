/**
 * HTTP surface of the companion (Hono). Route reference: docs/companion-api.md.
 *
 * Two kinds of callers:
 *  - Twenty app front components: `Authorization: Bearer <Twenty app token>`,
 *    verified against the configured Twenty server (src/twenty/auth.ts).
 *  - The /dialer and /standby pages: `X-Dialer-Session: <token>` minted by
 *    POST /api/session/dialer (src/session/dialer-session.ts).
 * Provider webhooks are verified by the provider adapter's signature check
 * on the RAW body, de-duplicated, then dispatched.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { Hono, type Context } from 'hono';

import {
  checkCompliance,
  checkOutboundCall,
  clickToCall,
  getOwnCall,
  handleCallEvent,
  reportBrowserEnd,
  type CallDeps,
} from '../calls/service.js';
import type { CompanionConfig } from '../config.js';
import { dialerPage, errorPage, standbyPage } from '../pages/html.js';
import { signedUrl, verifySignedPath } from '../recordings/signed-url.js';
import { mintDialerSession, verifyDialerSession } from '../session/dialer-session.js';
import type { SendSmsResult } from '../sms/service.js';
import type { ProviderSmsEvent } from '../providers/types.js';
import type { TwentyAuth, TwentyMember } from '../twenty/types.js';
import { deleteGreeting, getGreeting, GREETING_MAX_BYTES, GREETING_URL_TTL_SECS, putGreeting } from '../voicemail/greetings.js';
import { listVoicemails, markHeard, ownVoicemail } from '../voicemail/inbox.js';

export interface AppDeps extends CallDeps {
  config: CompanionConfig;
  twentyAuth: TwentyAuth;
  sms: {
    send(member: TwentyMember, input: { to: string; text: string; personId?: string | null }): Promise<SendSmsResult>;
    handleEvent(event: ProviderSmsEvent): Promise<void>;
  };
  /** Directory holding the browser bundles (dialer.js, standby.js). */
  assetsDir: string;
}

/** Who is calling: a verified Twenty member or a dialer session. */
interface Caller {
  memberId: string;
  workspaceId: string;
  /** Present only for Twenty-token callers. */
  twenty?: TwentyMember;
  /** Present only for dialer-session callers. */
  session?: { lineId: string; personId?: string | null; phone?: string | null };
}

type AuthMode = 'twenty' | 'session' | 'either';

const json = (c: Context, status: number, body: unknown) => c.json(body as object, status as 200);

const greetingAudioPath = (memberId: string) => `/api/greeting/audio/${Buffer.from(memberId).toString('base64url')}`;

export function recordingPath(callId: string): string {
  return `/api/recordings/${encodeURIComponent(callId)}`;
}

/** Signed recording URL helper for CallDeps (what goes into phoneCall.recordingUrl). */
export function makeRecordingUrl(config: CompanionConfig): (callId: string) => string {
  return (callId) => signedUrl(config.publicBaseUrl, recordingPath(callId), { secret: config.sessionSecret, ttlSecs: config.recordings.signedUrlTtlSecs });
}

/** Signed greeting URL helper for CallDeps: null when the member has no recorded greeting. */
export function makeGreetingUrl(config: CompanionConfig, store: CallDeps['store']): (memberId: string) => Promise<string | null> {
  return async (memberId) =>
    (await store.greetings.get(memberId))
      ? signedUrl(config.publicBaseUrl, greetingAudioPath(memberId), { secret: config.sessionSecret, ttlSecs: GREETING_URL_TTL_SECS })
      : null;
}

export function createApp(deps: AppDeps): Hono {
  const { config } = deps;
  const app = new Hono();
  const secret = config.sessionSecret;
  const now = () => (deps.now?.() ?? new Date()).getTime();

  // ── CORS ─────────────────────────────────────────────────────────────
  // Front components run in a sandboxed iframe Web Worker, so they send
  // `Origin: null`; the Twenty origins themselves are allowed too. Auth is a
  // bearer token, never cookies, so no credentials mode is needed.
  const allowedOrigin = (origin: string | undefined) => {
    if (!origin) return null;
    if (origin === 'null' || config.twentyOrigins.includes(origin.replace(/\/+$/, ''))) return origin;
    return null;
  };
  app.use('/api/*', async (c, next) => {
    const origin = allowedOrigin(c.req.header('origin'));
    if (c.req.method === 'OPTIONS') {
      if (!origin) return c.body(null, 204);
      return c.body(null, 204, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, content-type, x-dialer-session',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      });
    }
    await next();
    if (origin) {
      c.res.headers.set('Access-Control-Allow-Origin', origin);
      c.res.headers.append('Vary', 'Origin');
    }
  });

  // ── auth helper ──────────────────────────────────────────────────────
  async function authenticate(c: Context, mode: AuthMode): Promise<Caller | Response> {
    const sessionToken = c.req.header('x-dialer-session');
    if (sessionToken && mode !== 'twenty') {
      const s = verifyDialerSession(sessionToken, { secret, now });
      if (!s) return json(c, 401, { error: 'invalid_token' });
      return { memberId: s.memberId, workspaceId: s.workspaceId, session: { lineId: s.lineId, personId: s.personId, phone: s.phone } };
    }
    if (mode === 'session') return json(c, 401, { error: 'missing_token' });
    const auth = await deps.twentyAuth.authenticate(c.req.header('authorization') ?? null);
    if (!auth.ok) return json(c, auth.status, { error: auth.error });
    return { memberId: auth.member.workspaceMemberId, workspaceId: auth.member.workspaceId, twenty: auth.member };
  }

  async function body<T>(c: Context): Promise<T | null> {
    try {
      const v = await c.req.json();
      return v && typeof v === 'object' ? (v as T) : null;
    } catch {
      return null;
    }
  }

  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  // ── health ───────────────────────────────────────────────────────────
  app.get('/healthz', (c) => c.json({ ok: true, provider: deps.provider.id }));

  // ── sessions ─────────────────────────────────────────────────────────
  app.post('/api/session/dialer', async (c) => {
    const caller = await authenticate(c, 'twenty');
    if (caller instanceof Response) return caller;
    const b = (await body<{ personId?: unknown; phone?: unknown }>(c)) ?? {};
    const line = await deps.store.lines.getByMember(caller.memberId);
    if (!line) return json(c, 409, { error: 'no_line' });
    const rawPhone = str(b.phone);
    const phone = rawPhone ? deps.toE164(rawPhone) : null;
    if (rawPhone && !phone) return json(c, 400, { error: 'invalid_number' });
    const { token, expiresAt } = mintDialerSession(
      { memberId: caller.memberId, workspaceId: caller.workspaceId, lineId: line.id, personId: str(b.personId), phone },
      { secret, now },
    );
    return c.json({ url: `${config.publicBaseUrl}/dialer?session=${encodeURIComponent(token)}`, standbyUrl: `${config.publicBaseUrl}/standby?session=${encodeURIComponent(token)}`, expiresAt });
  });

  app.get('/api/session/resolve', async (c) => {
    const caller = await authenticate(c, 'session');
    if (caller instanceof Response) return caller;
    const line = await deps.store.lines.get(caller.session!.lineId);
    if (!line || line.memberId !== caller.memberId) return json(c, 409, { error: 'no_line' });
    let target: { phone: string | null; personId: string | null; name: string | null } | null = null;
    const { personId, phone } = caller.session!;
    if (personId || phone) {
      const person = personId ? await deps.twenty.getPerson(personId).catch(() => null) : null;
      target = { phone: phone ?? person?.phones[0] ?? null, personId: personId ?? null, name: person?.name || null };
    }
    return c.json({
      member: { id: caller.memberId },
      line: { number: line.number, displayName: line.displayName },
      target,
    });
  });

  app.post('/api/webrtc/token', async (c) => {
    const caller = await authenticate(c, 'session');
    if (caller instanceof Response) return caller;
    const line = await deps.store.lines.get(caller.session!.lineId);
    if (!line || line.memberId !== caller.memberId || line.status !== 'active') return json(c, 409, { error: 'no_line' });
    try {
      const t = await deps.provider.webrtc.issueClientToken(line);
      c.header('Cache-Control', 'no-store');
      return c.json({ token: t.token, expiresAt: t.expiresAt, browserClient: t.browserClient, callerNumber: line.number });
    } catch (err) {
      deps.log.error('webrtc token failed', { error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' });
      return json(c, 502, { error: 'provider_error' });
    }
  });

  // ── calls ────────────────────────────────────────────────────────────
  app.post('/api/calls/check', async (c) => {
    const caller = await authenticate(c, 'either');
    if (caller instanceof Response) return caller;
    const b = await body<{ to?: unknown; personId?: unknown }>(c);
    if (!b) return json(c, 400, { error: 'invalid_body' });
    const r = await checkOutboundCall({ workspaceMemberId: caller.memberId }, { to: str(b.to) ?? '', personId: str(b.personId) ?? caller.session?.personId ?? null }, deps);
    if (r.ok) return c.json({ allowed: true, number: r.number });
    return json(c, r.status, { allowed: false, error: r.error, detail: r.detail, nextAllowedAt: r.nextAllowedAt ?? null });
  });

  app.post('/api/calls/click-to-call', async (c) => {
    const caller = await authenticate(c, 'twenty');
    if (caller instanceof Response) return caller;
    const b = await body<{ to?: unknown; personId?: unknown }>(c);
    if (!b) return json(c, 400, { error: 'invalid_body' });
    const r = await clickToCall({ workspaceMemberId: caller.memberId }, { to: str(b.to) ?? '', personId: str(b.personId) }, deps);
    if (r.ok) return c.json({ callId: r.call.id });
    return json(c, r.status, { error: r.error, detail: r.detail, nextAllowedAt: r.nextAllowedAt ?? null });
  });

  app.get('/api/calls/:id', async (c) => {
    const caller = await authenticate(c, 'either');
    if (caller instanceof Response) return caller;
    const call = await getOwnCall({ workspaceMemberId: caller.memberId }, c.req.param('id'), deps);
    return call ? c.json(call) : json(c, 404, { error: 'not_found' });
  });

  app.post('/api/calls/:id/end', async (c) => {
    const caller = await authenticate(c, 'session');
    if (caller instanceof Response) return caller;
    const b = (await body<{ cause?: unknown }>(c)) ?? {};
    const r = await reportBrowserEnd({ workspaceMemberId: caller.memberId }, c.req.param('id'), str(b.cause) ?? 'unknown', deps);
    return r.ok ? c.json({ ok: true }) : json(c, r.status, { error: r.error });
  });

  app.get('/api/precheck', async (c) => {
    const caller = await authenticate(c, 'twenty');
    if (caller instanceof Response) return caller;
    const channel = c.req.query('channel') === 'sms' ? 'sms' : 'call';
    const personId = str(c.req.query('personId'));
    // The person is looked up once: it supplies the phone when the caller only
    // sent personId, and the lead's own time zone when the workspace stores one.
    const person = personId ? await deps.twenty.getPerson(personId).catch(() => null) : null;
    const number = deps.toE164(c.req.query('phone') ?? person?.phones[0] ?? '');
    if (!number) return json(c, 400, { error: personId && !c.req.query('phone') ? 'no_phone' : 'invalid_number' });
    let doNotContact: { allowed: boolean; reason?: string };
    try {
      const d = await deps.dnc.check({ number, channel, personId });
      doNotContact = d.allowed ? { allowed: true } : { allowed: false, reason: d.reason };
    } catch {
      doNotContact = { allowed: false, reason: 'check_failed' };
    }
    const hours = deps.callingHours({ number, timeZone: person?.timeZone ?? null, now: new Date(now()) });
    const verdict = await checkCompliance(number, { personId, channel }, deps);
    return c.json({
      allowed: verdict.ok,
      error: verdict.ok ? null : verdict.error,
      nextAllowedAt: verdict.ok ? null : verdict.nextAllowedAt ?? null,
      doNotContact,
      callingHours: hours,
    });
  });

  // ── sms ──────────────────────────────────────────────────────────────
  app.post('/api/sms/send', async (c) => {
    const caller = await authenticate(c, 'twenty');
    if (caller instanceof Response) return caller;
    const b = await body<{ to?: unknown; text?: unknown; personId?: unknown }>(c);
    if (!b || typeof b.text !== 'string') return json(c, 400, { error: 'invalid_body' });
    const r = await deps.sms.send(caller.twenty!, { to: str(b.to) ?? '', text: b.text, personId: str(b.personId) });
    if (r.ok) return c.json({ message: r.message });
    return json(c, r.status, { error: r.error, detail: r.detail, nextAllowedAt: r.nextAllowedAt ?? null });
  });

  // ── voicemail inbox ──────────────────────────────────────────────────
  app.get('/api/voicemails', async (c) => {
    const caller = await authenticate(c, 'either');
    if (caller instanceof Response) return caller;
    const list = await listVoicemails(caller.memberId, deps);
    return list ? c.json(list) : json(c, 409, { error: 'no_line' });
  });

  app.get('/api/voicemails/:id/audio', async (c) => {
    const caller = await authenticate(c, 'either');
    if (caller instanceof Response) return caller;
    const call = await ownVoicemail(caller.memberId, c.req.param('id'), deps);
    const audio = call?.recordingKey ? await deps.recordings.get(call.recordingKey) : null;
    if (!audio) return json(c, 404, { error: 'not_found' });
    return c.body(Buffer.from(audio.bytes), 200, { 'Content-Type': audio.contentType, 'Cache-Control': 'private, no-store' });
  });

  app.post('/api/voicemails/:id/heard', async (c) => {
    const caller = await authenticate(c, 'either');
    if (caller instanceof Response) return caller;
    return (await markHeard(caller.memberId, c.req.param('id'), deps)) ? c.json({ ok: true }) : json(c, 404, { error: 'not_found' });
  });

  // ── voicemail greeting ───────────────────────────────────────────────
  app.get('/api/greeting', async (c) => {
    const caller = await authenticate(c, 'either');
    if (caller instanceof Response) return caller;
    const g = await getGreeting(caller.memberId, deps);
    if (!g) return c.json({ greeting: null });
    const audioUrl = signedUrl(config.publicBaseUrl, greetingAudioPath(caller.memberId), { secret, ttlSecs: GREETING_URL_TTL_SECS, now });
    return c.json({ greeting: { durationSeconds: g.durationSeconds, updatedAt: g.updatedAt, audioUrl } });
  });

  app.put('/api/greeting', async (c) => {
    const caller = await authenticate(c, 'either');
    if (caller instanceof Response) return caller;
    const len = Number(c.req.header('content-length') ?? '0');
    if (len > GREETING_MAX_BYTES) return json(c, 413, { error: 'too_large' });
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const r = await putGreeting(caller.memberId, bytes, deps);
    return r.ok ? c.json({ greeting: { durationSeconds: r.greeting.durationSeconds, updatedAt: r.greeting.updatedAt } }) : json(c, r.status, { error: r.error });
  });

  app.delete('/api/greeting', async (c) => {
    const caller = await authenticate(c, 'either');
    if (caller instanceof Response) return caller;
    await deleteGreeting(caller.memberId, deps);
    return c.json({ ok: true });
  });

  /** Signed (no auth header): fetched by the provider while playing voicemail. */
  app.get('/api/greeting/audio/:member', async (c) => {
    const p = `/api/greeting/audio/${c.req.param('member')}`;
    if (!verifySignedPath(p, c.req.query('exp'), c.req.query('sig'), { secret, now })) return json(c, 403, { error: 'forbidden' });
    let memberId: string;
    try {
      memberId = Buffer.from(c.req.param('member'), 'base64url').toString('utf8');
    } catch {
      return json(c, 404, { error: 'not_found' });
    }
    const g = await deps.store.greetings.get(memberId);
    const audio = g ? await deps.recordings.get(g.audioKey) : null;
    if (!audio) return json(c, 404, { error: 'not_found' });
    return c.body(Buffer.from(audio.bytes), 200, { 'Content-Type': audio.contentType, 'Cache-Control': 'private, no-store' });
  });

  /** Signed (no auth header): the link stored in Twenty's phoneCall.recordingUrl. */
  app.get('/api/recordings/:callId', async (c) => {
    const callId = c.req.param('callId');
    if (!verifySignedPath(recordingPath(callId), c.req.query('exp'), c.req.query('sig'), { secret, now })) return json(c, 403, { error: 'forbidden' });
    const call = await deps.store.calls.get(callId);
    const audio = call?.recordingKey ? await deps.recordings.get(call.recordingKey) : null;
    if (!audio) return json(c, 404, { error: 'not_found' });
    return c.body(Buffer.from(audio.bytes), 200, { 'Content-Type': audio.contentType, 'Cache-Control': 'private, no-store' });
  });

  // ── provider webhooks ────────────────────────────────────────────────
  app.post('/webhooks/:provider', async (c) => {
    if (c.req.param('provider') !== deps.provider.id) return json(c, 404, { error: 'not_found' });
    const rawBody = await c.req.text();
    const headers: Record<string, string | undefined> = {};
    c.req.raw.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    const url = `${config.publicBaseUrl}${new URL(c.req.url).pathname}`;
    const verified = await deps.provider.webhooks.verify({ rawBody, headers, url }, new Date(now()));
    if (!verified.ok) {
      deps.log.warn('webhook signature rejected', { provider: deps.provider.id, reason: verified.reason });
      return json(c, 401, { error: 'invalid_signature' });
    }
    let event;
    try {
      event = deps.provider.webhooks.parse(rawBody);
    } catch {
      return json(c, 400, { error: 'invalid_body' });
    }
    if (!event) return c.json({ ok: true, ignored: true });
    const dedupeKey = `${deps.provider.id}:${event.eventId}`;
    if (!(await deps.store.markEventSeen(dedupeKey))) return c.json({ ok: true, duplicate: true });
    try {
      if (event.type === 'call') {
        const r = await handleCallEvent(event, deps);
        return c.json({ ok: true, ...r });
      }
      await deps.sms.handleEvent(event);
      return c.json({ ok: true });
    } catch (err) {
      await deps.store.forgetEvent(dedupeKey).catch(() => undefined);
      deps.log.error('webhook processing failed', { provider: deps.provider.id, kind: event.kind, error: err instanceof Error ? err.message.slice(0, 300) : 'unknown' });
      return json(c, 500, { error: 'processing_failed' });
    }
  });

  // ── pages ────────────────────────────────────────────────────────────
  const frameAncestors = ["'self'", ...config.twentyOrigins].join(' ');
  const pageHeaders = {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `frame-ancestors ${frameAncestors}; default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https: wss:; media-src 'self' blob: https:; img-src 'self' data:`,
    'Permissions-Policy': 'microphone=(self)',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  };
  const page = (render: (s: string) => string) => async (c: Context) => {
    const token = c.req.query('session') ?? '';
    if (!verifyDialerSession(token, { secret, now })) return c.body(errorPage('This calling session has expired.'), 401, pageHeaders);
    return c.body(render(token), 200, pageHeaders);
  };
  app.get('/dialer', page(dialerPage));
  app.get('/standby', page(standbyPage));

  app.get('/assets/:file', async (c) => {
    const file = c.req.param('file');
    if (!/^[a-z0-9-]+\.js(\.map)?$/.test(file)) return c.notFound();
    try {
      const content = await readFile(path.join(deps.assetsDir, file));
      return c.body(content, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
    } catch {
      return c.notFound();
    }
  });

  return app;
}
