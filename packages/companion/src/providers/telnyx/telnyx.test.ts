import { generateKeyPairSync, sign } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../config.js';
import type { PhoneLine } from '../../domain/types.js';
import { providerContractSuite } from '../contract.js';
import { createProvider } from '../registry.js';
import { ProviderError } from '../types.js';
import { createTelnyxAdapter, decodeClientState, encodeClientState, machineDetectionResult, telnyxCustomHeaders, telnyxDisplayName } from './index.js';

const API_KEY = 'KEY_TEST_DO_NOT_USE_0123456789';
const NOW = new Date('2026-01-15T15:00:00Z');
const nowSecs = () => String(Math.floor(NOW.getTime() / 1000));

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// Raw 32-byte public key, base64: the format the Telnyx portal shows.
const PUBLIC_KEY_B64 = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(12).toString('base64');

function signWebhook(rawBody: string, timestamp = nowSecs()): Record<string, string> {
  const sig = sign(null, Buffer.from(`${timestamp}|${rawBody}`), privateKey).toString('base64');
  return { 'telnyx-signature-ed25519': sig, 'telnyx-timestamp': timestamp };
}

const LINE: PhoneLine = {
  id: 'line-1',
  memberId: 'member-1',
  memberEmail: 'rep@example.com',
  displayName: 'Sample Rep',
  number: '+12125550199',
  cellNumber: null,
  provider: 'telnyx',
  providerRefs: { numberId: 'num-1', webrtcCredentialId: 'cred-1', sipUsername: 'gencredSample' },
  status: 'active',
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
};

const json = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function makeFixture() {
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  let failNext: number | null = null;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, init });
    if (failNext !== null) {
      const status = failNext;
      failNext = null;
      return json(status, { errors: [{ code: '90000', title: 'Sample failure' }] });
    }
    const path = url.replace('https://api.telnyx.test/v2', '');
    const method = init?.method ?? 'GET';
    if (method === 'POST' && path === '/calls') return json(200, { data: { call_control_id: 'v3:leg-new' } });
    if (path.startsWith('/calls/')) return json(200, { data: { result: 'ok' } });
    if (path.startsWith('/telephony_credentials/') && path.endsWith('/token')) return new Response('header.eyJleHAiOjE5MDAwMDAwMDB9.sig', { status: 201 });
    if (method === 'POST' && path === '/telephony_credentials') return json(200, { data: { id: 'cred-2', sip_username: 'gencredNew' } });
    if (method === 'POST' && path === '/messages') return json(200, { data: { id: 'msg-1', to: [{ status: 'queued' }] } });
    if (path.startsWith('/available_phone_numbers')) {
      return json(200, { data: [{ phone_number: '+12125550142', region_information: [{ region_name: 'NY' }], cost_information: { monthly_cost: '1.00' } }] });
    }
    if (method === 'POST' && path === '/number_orders') return json(200, { data: { id: 'order-1' } });
    if (method === 'GET' && path.startsWith('/phone_numbers?')) return json(200, { data: [{ id: 'num-9' }] });
    if (method === 'PATCH' && path.startsWith('/phone_numbers/')) return json(200, { data: {} });
    if (method === 'DELETE' && path.startsWith('/phone_numbers/')) return json(200, { data: {} });
    if (url.startsWith('https://storage.example.com/')) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    return json(404, { errors: [{ code: '404', title: 'Not found' }] });
  }) as typeof fetch;

  const adapter = createTelnyxAdapter({
    apiKey: API_KEY,
    webhookPublicKey: PUBLIC_KEY_B64,
    callControlAppId: 'cc-app-1',
    messagingProfileId: 'mp-1',
    credentialConnectionId: 'conn-cred-1',
    apiBaseUrl: 'https://api.telnyx.test/v2',
    fetchImpl,
    now: () => NOW,
  });
  return { adapter, fetchCalls, failNextRequest: (s: number) => void (failNext = s), fetchImpl };
}

const callEvent = (eventType: string, payload: Record<string, unknown>, id = 'evt-1') =>
  JSON.stringify({ data: { record_type: 'event', id, event_type: eventType, occurred_at: '2026-01-15T15:00:00.000Z', payload } });

const msgEvent = (eventType: string, payload: Record<string, unknown>) =>
  JSON.stringify({ data: { record_type: 'event', id: 'evt-m', event_type: eventType, occurred_at: '2026-01-15T15:00:00.000Z', payload } });

providerContractSuite('telnyx', () => {
  const f = makeFixture();
  return {
    adapter: f.adapter,
    fetchCalls: f.fetchCalls,
    signWebhook: (raw) => signWebhook(raw),
    sampleLine: LINE,
    failNextRequest: f.failNextRequest,
    secret: API_KEY,
    sampleWebhooks: {
      callAnswered: callEvent('call.answered', { call_control_id: 'v3:leg-1', direction: 'outgoing', from: LINE.number, to: '+12125550100' }),
      smsReceived: msgEvent('message.received', { id: 'm-1', text: 'Hi', from: { phone_number: '+12125550100' }, to: [{ phone_number: LINE.number }] }),
    },
  };
});

describe('telnyx webhook signatures', () => {
  const body = callEvent('call.hangup', { call_control_id: 'v3:leg-1' });

  it('rejects a stale timestamp even with a valid signature', async () => {
    const { adapter } = makeFixture();
    const old = String(Math.floor(NOW.getTime() / 1000) - 301);
    expect(await adapter.webhooks.verify({ rawBody: body, headers: signWebhook(body, old), url: '' })).toEqual({ ok: false, reason: 'stale_timestamp' });
  });

  it('accepts a timestamp within five minutes', async () => {
    const { adapter } = makeFixture();
    const recent = String(Math.floor(NOW.getTime() / 1000) - 299);
    expect(await adapter.webhooks.verify({ rawBody: body, headers: signWebhook(body, recent), url: '' })).toEqual({ ok: true });
  });

  it('rejects a signature made with another key', async () => {
    const { adapter } = makeFixture();
    const other = generateKeyPairSync('ed25519').privateKey;
    const ts = nowSecs();
    const forged = sign(null, Buffer.from(`${ts}|${body}`), other).toString('base64');
    expect(await adapter.webhooks.verify({ rawBody: body, headers: { 'telnyx-signature-ed25519': forged, 'telnyx-timestamp': ts }, url: '' })).toEqual({
      ok: false,
      reason: 'signature_mismatch',
    });
  });

  it('rejects a signature replayed with a different timestamp', async () => {
    const { adapter } = makeFixture();
    const headers = signWebhook(body);
    headers['telnyx-timestamp'] = String(Number(headers['telnyx-timestamp']) + 1);
    expect((await adapter.webhooks.verify({ rawBody: body, headers, url: '' })).ok).toBe(false);
  });

  it('rejects everything when no public key is configured', async () => {
    const adapter = createTelnyxAdapter({
      apiKey: API_KEY,
      webhookPublicKey: '',
      callControlAppId: 'cc',
      messagingProfileId: '',
      credentialConnectionId: '',
      apiBaseUrl: 'https://api.telnyx.test/v2',
      now: () => NOW,
    });
    expect(await adapter.webhooks.verify({ rawBody: body, headers: signWebhook(body), url: '' })).toEqual({
      ok: false,
      reason: 'webhook_public_key_not_configured',
    });
  });

  it('rejects malformed signatures and timestamps', async () => {
    const { adapter } = makeFixture();
    expect((await adapter.webhooks.verify({ rawBody: body, headers: { 'telnyx-signature-ed25519': 'abc', 'telnyx-timestamp': nowSecs() }, url: '' })).ok).toBe(false);
    expect((await adapter.webhooks.verify({ rawBody: body, headers: { ...signWebhook(body), 'telnyx-timestamp': 'soon' }, url: '' })).ok).toBe(false);
  });
});

describe('telnyx event parsing', () => {
  const { adapter } = makeFixture();
  const state = encodeClientState({ callId: 'call-42', leg: 'rep' });

  it('normalizes a call.initiated with client state', () => {
    expect(
      adapter.webhooks.parse(
        callEvent('call.initiated', { call_control_id: 'v3:a', connection_id: 'conn-1', client_state: state, direction: 'incoming', from: '+12125550100', to: LINE.number }),
      ),
    ).toEqual({
      type: 'call',
      kind: 'call.initiated',
      eventId: 'evt-1',
      occurredAt: '2026-01-15T15:00:00.000Z',
      legId: 'v3:a',
      correlation: { callId: 'call-42', leg: 'rep' },
      direction: 'inbound',
      from: '+12125550100',
      to: LINE.number,
      connectionRef: 'conn-1',
      hangupCause: null,
      hangupSource: null,
      machineDetection: null,
      digits: null,
      recordingUrl: null,
      recordingDurationSecs: null,
    });
  });

  it('normalizes hangup cause and source', () => {
    expect(adapter.webhooks.parse(callEvent('call.hangup', { call_control_id: 'v3:a', hangup_cause: 'normal_clearing', hangup_source: 'callee' }))).toMatchObject({
      kind: 'call.hangup',
      hangupCause: 'normal_clearing',
      hangupSource: 'callee',
    });
  });

  it('normalizes standard and premium machine detection', () => {
    expect(adapter.webhooks.parse(callEvent('call.machine.detection.ended', { call_control_id: 'v3:a', result: 'human' }))).toMatchObject({
      kind: 'call.machine_detection',
      machineDetection: 'human',
    });
    expect(adapter.webhooks.parse(callEvent('call.machine.premium.detection.ended', { call_control_id: 'v3:a', result: 'human_residence' }))).toMatchObject({
      machineDetection: 'human',
    });
  });

  it('maps AMD results', () => {
    expect(machineDetectionResult('human_business')).toBe('human');
    expect(machineDetectionResult('machine')).toBe('machine');
    expect(machineDetectionResult('beep_detected')).toBe('machine');
    expect(machineDetectionResult('fax_detected')).toBe('fax');
    expect(machineDetectionResult('silence')).toBe('silence');
    expect(machineDetectionResult('not_sure')).toBe('not_sure');
    expect(machineDetectionResult(undefined)).toBe('not_sure');
  });

  it('normalizes gather digits, DTMF and recordings', () => {
    expect(adapter.webhooks.parse(callEvent('call.gather.ended', { call_control_id: 'v3:a', digits: '1' }))).toMatchObject({ kind: 'call.gather_ended', digits: '1' });
    expect(adapter.webhooks.parse(callEvent('call.dtmf.received', { call_control_id: 'v3:a', digit: '#' }))).toMatchObject({ kind: 'call.dtmf', digits: '#' });
    expect(
      adapter.webhooks.parse(
        callEvent('call.recording.saved', {
          call_control_id: 'v3:a',
          recording_urls: { mp3: 'https://storage.example.com/rec.mp3' },
          recording_started_at: '2026-01-15T15:00:00Z',
          recording_ended_at: '2026-01-15T15:01:05Z',
        }),
      ),
    ).toMatchObject({ kind: 'call.recording_saved', recordingUrl: 'https://storage.example.com/rec.mp3', recordingDurationSecs: 65 });
  });

  it('ignores unknown call events, events without a leg id, and foreign client state', () => {
    expect(adapter.webhooks.parse(callEvent('call.fork.started', { call_control_id: 'v3:a' }))).toBeNull();
    expect(adapter.webhooks.parse(callEvent('call.answered', {}))).toBeNull();
    const foreign = Buffer.from('not json').toString('base64');
    expect(adapter.webhooks.parse(callEvent('call.answered', { call_control_id: 'v3:a', client_state: foreign }))).toMatchObject({ correlation: null });
  });

  it('normalizes messaging events', () => {
    const base = { id: 'm-1', text: 'STOP', from: { phone_number: '+12125550100' }, to: [{ phone_number: LINE.number }] };
    expect(adapter.webhooks.parse(msgEvent('message.received', base))).toEqual({
      type: 'sms',
      kind: 'sms.received',
      eventId: 'evt-m',
      occurredAt: '2026-01-15T15:00:00.000Z',
      providerMessageId: 'm-1',
      from: '+12125550100',
      to: LINE.number,
      text: 'STOP',
      errorCode: null,
    });
    const out = { ...base, from: { phone_number: LINE.number }, to: [{ phone_number: '+12125550100', status: 'delivered' }] };
    expect(adapter.webhooks.parse(msgEvent('message.finalized', out))).toMatchObject({ kind: 'sms.delivered' });
    expect(adapter.webhooks.parse(msgEvent('message.finalized', { ...out, to: [{ phone_number: '+12125550100', status: 'delivery_unconfirmed' }] }))).toMatchObject({
      kind: 'sms.sent',
    });
    expect(
      adapter.webhooks.parse(msgEvent('message.finalized', { ...out, to: [{ phone_number: '+12125550100', status: 'delivery_failed' }], errors: [{ code: 40008 }] })),
    ).toMatchObject({ kind: 'sms.failed', errorCode: '40008' });
    expect(adapter.webhooks.parse(msgEvent('message.sent', out))).toMatchObject({ kind: 'sms.sent' });
  });
});

describe('telnyx call control requests', () => {
  it('dials with the call control app, client state, AMD, display name and X- headers', async () => {
    const f = makeFixture();
    await f.adapter.calls.dial({
      from: LINE.number,
      to: 'sip:gencredSample@sip.telnyx.com',
      line: LINE,
      correlation: { callId: 'call-7', leg: 'browser' },
      timeoutSecs: 15,
      answeringMachineDetection: true,
      fromDisplayName: 'Pat "Sample" Lead\n',
      customHeaders: { 'Caller-Name': 'Pat Sample', 'X-Caller-Number': '+12125550100' },
      idempotencyKey: 'call-7:ring-browser',
    });
    const call = f.fetchCalls[0];
    expect(call.url).toBe('https://api.telnyx.test/v2/calls');
    expect((call.init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`);
    const body = JSON.parse(String(call.init?.body));
    expect(body).toEqual({
      connection_id: 'cc-app-1',
      to: 'sip:gencredSample@sip.telnyx.com',
      from: LINE.number,
      client_state: encodeClientState({ callId: 'call-7', leg: 'browser' }),
      answering_machine_detection: 'detect',
      timeout_secs: 15,
      from_display_name: 'Pat Sample Lead',
      custom_headers: [
        { name: 'X-Caller-Name', value: 'Pat Sample' },
        { name: 'X-Caller-Number', value: '+12125550100' },
      ],
      command_id: 'call-7:ring-browser',
    });
    expect(decodeClientState(body.client_state)).toEqual({ callId: 'call-7', leg: 'browser' });
  });

  it.each([
    ['answer', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.answer('L', { callId: 'c', leg: 'prospect' }), 'answer'],
    ['bridge', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.bridge('L', 'M'), 'bridge'],
    ['playAudio', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.playAudio('L', 'https://companion.example.com/a.wav'), 'playback_start'],
    ['gather', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.gather('L', { prompt: 'Press 1', maxDigits: 1, timeoutMs: 8000, validDigits: '1' }), 'gather_using_speak'],
    ['startRecording', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.startRecording('L', { channels: 'single', beep: true, maxLengthSecs: 120 }), 'record_start'],
    ['stopRecording', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.stopRecording('L'), 'record_stop'],
    ['transfer', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.transfer('L', '+12125550100', LINE.number), 'transfer'],
    ['sendDtmf', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.sendDtmf('L', '12#'), 'send_dtmf'],
    ['hangup', (a: ReturnType<typeof makeFixture>['adapter']) => a.calls.hangup('L'), 'hangup'],
  ])('%s posts to the matching action', async (_n, run, action) => {
    const f = makeFixture();
    await run(f.adapter);
    expect(f.fetchCalls[0].url).toBe(`https://api.telnyx.test/v2/calls/L/actions/${action}`);
    expect(f.fetchCalls[0].init?.method).toBe('POST');
  });

  it('records voicemail as single-channel mp3 with a beep and cap', async () => {
    const f = makeFixture();
    await f.adapter.calls.startRecording('L', { channels: 'single', beep: true, maxLengthSecs: 120 });
    expect(JSON.parse(String(f.fetchCalls[0].init?.body))).toEqual({ format: 'mp3', channels: 'single', play_beep: true, max_length: 120 });
  });

  it('reports the vendor error code and status', async () => {
    const f = makeFixture();
    f.failNextRequest(422);
    const err = (await f.adapter.calls.bridge('L', 'M').catch((e: unknown) => e)) as ProviderError;
    expect(err).toBeInstanceOf(ProviderError);
    expect(err).toMatchObject({ status: 422, code: '90000', provider: 'telnyx' });
    expect(err.message).not.toContain(API_KEY);
  });

  it('turns network failures into ProviderError', async () => {
    const adapter = createTelnyxAdapter({
      apiKey: API_KEY,
      webhookPublicKey: PUBLIC_KEY_B64,
      callControlAppId: 'cc',
      messagingProfileId: '',
      credentialConnectionId: '',
      apiBaseUrl: 'https://api.telnyx.test/v2',
      fetchImpl: (async () => { throw new TypeError('fetch failed'); }) as typeof fetch,
    });
    await expect(adapter.calls.hangup('L')).rejects.toMatchObject({ name: 'ProviderError', code: 'network_error' });
  });
});

describe('telnyx webrtc, sms, recordings and numbers', () => {
  it('mints a token for the line credential and reads its JWT expiry', async () => {
    const f = makeFixture();
    const t = await f.adapter.webrtc.issueClientToken(LINE);
    expect(f.fetchCalls[0].url).toBe('https://api.telnyx.test/v2/telephony_credentials/cred-1/token');
    expect(t).toEqual({ token: 'header.eyJleHAiOjE5MDAwMDAwMDB9.sig', expiresAt: new Date(1_900_000_000_000).toISOString(), browserClient: 'telnyx' });
    expect(f.adapter.webrtc.browserDialTarget(LINE)).toBe('sip:gencredSample@sip.telnyx.com');
  });

  it('sends SMS through the messaging profile', async () => {
    const f = makeFixture();
    await f.adapter.sms.send({ from: LINE.number, to: '+12125550100', text: 'Hello', line: LINE, statusCallbackUrl: 'https://companion.example.com/webhooks/telnyx' });
    expect(JSON.parse(String(f.fetchCalls[0].init?.body))).toEqual({
      from: LINE.number,
      to: '+12125550100',
      text: 'Hello',
      messaging_profile_id: 'mp-1',
      webhook_url: 'https://companion.example.com/webhooks/telnyx',
    });
  });

  it('downloads recordings without sending the API key and refuses non-https URLs', async () => {
    const f = makeFixture();
    const rec = await f.adapter.recordings.download('https://storage.example.com/rec.mp3?X-Signature=abc');
    expect(rec).toEqual({ bytes: new Uint8Array([1, 2, 3]), contentType: 'audio/mpeg' });
    expect(f.fetchCalls[0].init?.headers).toBeUndefined();
    await expect(f.adapter.recordings.download('http://storage.example.com/rec.mp3')).rejects.toBeInstanceOf(ProviderError);
  });

  it('searches, purchases, attaches and releases numbers', async () => {
    const f = makeFixture();
    expect(await f.adapter.numbers.searchAvailable({ country: 'US', areaCode: '212' })).toEqual([
      { number: '+12125550142', region: 'NY', monthlyCost: '1.00' },
    ]);
    expect(decodeURIComponent(f.fetchCalls[0].url)).toContain('filter[national_destination_code]=212');

    f.fetchCalls.length = 0;
    expect(await f.adapter.numbers.purchase('+12125550142')).toEqual({ number: '+12125550142', providerRefs: { numberId: 'num-9' } });
    expect(f.fetchCalls.map((c) => `${c.init?.method} ${c.url.replace('https://api.telnyx.test/v2', '').split('?')[0]}`)).toEqual([
      'POST /number_orders',
      'GET /phone_numbers',
      'PATCH /phone_numbers/num-9',
      'PATCH /phone_numbers/num-9/messaging',
    ]);

    f.fetchCalls.length = 0;
    await f.adapter.numbers.release(LINE);
    expect(f.fetchCalls[0]).toMatchObject({ url: 'https://api.telnyx.test/v2/phone_numbers/num-1', init: { method: 'DELETE' } });
    await expect(f.adapter.numbers.release({ ...LINE, providerRefs: {} })).rejects.toBeInstanceOf(ProviderError);
  });

  it('creates a browser credential on the credential connection', async () => {
    const f = makeFixture();
    expect(await f.adapter.numbers.createBrowserCredential(LINE)).toEqual({ webrtcCredentialId: 'cred-2', sipUsername: 'gencredNew' });
    expect(JSON.parse(String(f.fetchCalls[0].init?.body))).toEqual({ connection_id: 'conn-cred-1', name: 'line-line-1' });
  });
});

describe('helpers', () => {
  it('sanitizes display names', () => {
    expect(telnyxDisplayName('  José  O\'Brien – Example Co ')).toBe('Jose OBrien Example Co');
    expect(telnyxDisplayName('')).toBe('Incoming call');
    expect(telnyxDisplayName('x'.repeat(300))).toHaveLength(128);
  });

  it('prefixes custom headers with X- and strips line breaks', () => {
    expect(telnyxCustomHeaders({ 'Lead Name': 'A\r\nB', 'x-ok': 'v', empty: '' })).toEqual([
      { name: 'X-LeadName', value: 'A B' },
      { name: 'x-ok', value: 'v' },
    ]);
  });
});

describe('registry', () => {
  it('builds the telnyx adapter from config', () => {
    const config = loadConfig({ TELEPHONY_PROVIDER: 'telnyx' }, { strict: false });
    expect(createProvider(config).id).toBe('telnyx');
  });

  it('names supported and roadmap providers for an unknown id', () => {
    const config = loadConfig({ TELEPHONY_PROVIDER: 'twilio' }, { strict: false });
    expect(() => createProvider(config)).toThrow(/Supported: telnyx.*twilio and vonage adapters are on the roadmap/);
  });
});
