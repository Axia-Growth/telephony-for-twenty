/**
 * Telnyx provider adapter (Call Control + WebRTC + Messaging + Numbers).
 *
 * Deployment-level Telnyx resources come from configuration:
 *   callControlAppId        Call Control Application: connection_id for every
 *                           dialed leg; numbers are attached to it for voice.
 *   messagingProfileId      Messaging profile numbers are attached to for SMS.
 *   credentialConnectionId  Credential connection that browser (WebRTC)
 *                           credentials are created on.
 *
 * Per-line refs stored in `PhoneLine.providerRefs`:
 *   numberId            Telnyx phone number id (for release / re-attach).
 *   webrtcCredentialId  Telnyx telephony credential the browser logs in with.
 *   sipUsername         That credential's SIP username (inbound browser ring
 *                       target: sip:<sipUsername>@sip.telnyx.com).
 *
 * Every Telnyx HTTP request goes through ./http.ts.
 * API reference: https://developers.telnyx.com/api
 */

import type { PhoneLine } from '../../domain/types.js';
import {
  ProviderError,
  type AvailableNumber,
  type CallControl,
  type NumberProvisioning,
  type ProviderAdapter,
  type ProvisionedNumber,
  type RecordingProvider,
  type SmsProvider,
  type WebRtcProvider,
} from '../types.js';
import { encodeClientState } from './client-state.js';
import { createTelnyxHttp, type TelnyxHttp } from './http.js';
import { createTelnyxWebhooks } from './webhooks.js';

export interface TelnyxAdapterOptions {
  apiKey: string;
  webhookPublicKey: string;
  callControlAppId: string;
  messagingProfileId: string;
  credentialConnectionId: string;
  apiBaseUrl: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export const TELNYX_SIP_DOMAIN = 'sip.telnyx.com';
const DISPLAY_NAME_MAX = 128;
const DISPLAY_NAME_FALLBACK = 'Incoming call';
const DEFAULT_TOKEN_TTL_MS = 60 * 60 * 1000;

/** Telnyx accepts a restricted character set in from_display_name. */
export function telnyxDisplayName(raw: string | null | undefined): string {
  const clean = (raw ?? '')
    .normalize('NFKD')
    .replace(/[\s\x00-\x1F\x7F]+/g, ' ')
    .replace(/[^A-Za-z0-9 \-_~!.+]/g, '')
    .replace(/ +/g, ' ')
    .trim()
    .slice(0, DISPLAY_NAME_MAX)
    .trim();
  return clean || DISPLAY_NAME_FALLBACK;
}

/** Telnyx custom SIP headers must be named X-*; values are single-line. */
export function telnyxCustomHeaders(headers: Record<string, string> | undefined): Array<{ name: string; value: string }> {
  if (!headers) return [];
  const out: Array<{ name: string; value: string }> = [];
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const base = rawName.replace(/[^A-Za-z0-9-]/g, '');
    if (!base) continue;
    const name = /^x-/i.test(base) ? base : `X-${base}`;
    const value = String(rawValue ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 128);
    if (value) out.push({ name, value });
  }
  return out;
}

/** `exp` of an unverified JWT in ms, or null. Used only to report token expiry. */
function jwtExpiryMs(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const exp = (JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { exp?: unknown }).exp;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

const enc = encodeURIComponent;

function createCalls(telnyx: TelnyxHttp, opts: TelnyxAdapterOptions): CallControl {
  const action = (op: string, legId: string, name: string, body: Record<string, unknown> = {}) =>
    telnyx(op, 'POST', `/calls/${enc(legId)}/actions/${name}`, body).then(() => undefined);
  return {
    async dial(req) {
      if (!opts.callControlAppId) throw new ProviderError('Telnyx dial: TELNYX_CALL_CONTROL_APP_ID is not configured', 'telnyx', null, 'not_configured');
      const headers = telnyxCustomHeaders(req.customHeaders);
      const res = await telnyx<{ data?: { call_control_id?: unknown } }>('dial', 'POST', '/calls', {
        connection_id: opts.callControlAppId,
        to: req.to,
        from: req.from,
        client_state: encodeClientState(req.correlation),
        answering_machine_detection: req.answeringMachineDetection ? 'detect' : 'disabled',
        ...(req.timeoutSecs !== undefined ? { timeout_secs: req.timeoutSecs } : {}),
        ...(req.fromDisplayName !== undefined ? { from_display_name: telnyxDisplayName(req.fromDisplayName) } : {}),
        ...(headers.length ? { custom_headers: headers } : {}),
        ...(req.idempotencyKey ? { command_id: req.idempotencyKey } : {}),
      });
      const legId = res?.data?.call_control_id;
      if (typeof legId !== 'string' || !legId) throw new ProviderError('Telnyx dial: response had no call_control_id', 'telnyx', null, 'bad_response');
      return { legId };
    },
    answer: (legId, correlation) => action('answer', legId, 'answer', { client_state: encodeClientState(correlation) }),
    hangup: (legId) => action('hangup', legId, 'hangup'),
    bridge: (legId, otherLegId) => action('bridge', legId, 'bridge', { call_control_id: otherLegId }),
    speak: (legId, text) => action('speak', legId, 'speak', { payload: text, voice: 'female', language: 'en-US' }),
    playAudio: (legId, audioUrl) => action('playback', legId, 'playback_start', { audio_url: audioUrl }),
    gather: (legId, req) =>
      action('gather', legId, 'gather_using_speak', {
        payload: req.prompt,
        voice: 'female',
        language: 'en-US',
        minimum_digits: 1,
        maximum_digits: req.maxDigits,
        valid_digits: req.validDigits ?? '0123456789*#',
        timeout_millis: req.timeoutMs,
      }),
    startRecording: (legId, req) =>
      action('record_start', legId, 'record_start', {
        format: 'mp3',
        channels: req.channels,
        play_beep: req.beep ?? false,
        ...(req.maxLengthSecs ? { max_length: req.maxLengthSecs } : {}),
      }),
    stopRecording: (legId) => action('record_stop', legId, 'record_stop'),
    transfer: (legId, to, from) => action('transfer', legId, 'transfer', { to, from }),
    sendDtmf: (legId, digits) => action('send_dtmf', legId, 'send_dtmf', { digits }),
  };
}

function createWebRtc(telnyx: TelnyxHttp, now: () => Date): WebRtcProvider {
  return {
    async issueClientToken(line: PhoneLine) {
      const credentialId = line.providerRefs.webrtcCredentialId;
      if (!credentialId) {
        throw new ProviderError('Telnyx WebRTC token: this line has no browser credential (run provisioning)', 'telnyx', null, 'no_browser_credential');
      }
      const res = await telnyx<unknown>('webrtc_token', 'POST', `/telephony_credentials/${enc(credentialId)}/token`);
      const token = typeof res === 'string' ? res.replace(/^"|"$/g, '').trim() : '';
      if (!token) throw new ProviderError('Telnyx WebRTC token: empty response', 'telnyx', null, 'bad_response');
      const exp = jwtExpiryMs(token) ?? now().getTime() + DEFAULT_TOKEN_TTL_MS;
      return { token, expiresAt: new Date(exp).toISOString(), browserClient: 'telnyx' };
    },
    browserDialTarget(line) {
      const sip = line.providerRefs.sipUsername;
      return sip ? `sip:${sip}@${TELNYX_SIP_DOMAIN}` : null;
    },
  };
}

function createSms(telnyx: TelnyxHttp, opts: TelnyxAdapterOptions): SmsProvider {
  return {
    async send(req) {
      const res = await telnyx<{ data?: { id?: unknown; to?: Array<{ status?: unknown }> } }>('send_sms', 'POST', '/messages', {
        from: req.from,
        to: req.to,
        text: req.text,
        ...(opts.messagingProfileId ? { messaging_profile_id: opts.messagingProfileId } : {}),
        ...(req.statusCallbackUrl ? { webhook_url: req.statusCallbackUrl } : {}),
      });
      const id = res?.data?.id;
      if (typeof id !== 'string' || !id) throw new ProviderError('Telnyx send_sms: response had no message id', 'telnyx', null, 'bad_response');
      return { providerMessageId: id, status: res?.data?.to?.[0]?.status === 'sent' ? 'sent' : 'queued' };
    },
  };
}

function createRecordings(fetchImpl: typeof fetch): RecordingProvider {
  return {
    async download(recordingUrl) {
      // Telnyx recording URLs are short-lived pre-signed storage links: fetch them
      // WITHOUT the API key, and never echo the URL (it carries a signature).
      let url: URL;
      try {
        url = new URL(recordingUrl);
      } catch {
        throw new ProviderError('Telnyx recording download: invalid URL', 'telnyx', null, 'invalid_url');
      }
      if (url.protocol !== 'https:') throw new ProviderError('Telnyx recording download: URL must be https', 'telnyx', null, 'invalid_url');
      let res: Response;
      try {
        res = await fetchImpl(url.toString());
      } catch {
        throw new ProviderError('Telnyx recording download: network error', 'telnyx', null, 'network_error');
      }
      if (!res.ok) throw new ProviderError(`Telnyx recording download failed with HTTP ${res.status}`, 'telnyx', res.status, null);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const contentType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg';
      return { bytes, contentType };
    },
  };
}

function createNumbers(telnyx: TelnyxHttp, opts: TelnyxAdapterOptions): NumberProvisioning {
  const attachExisting = async (number: string): Promise<ProvisionedNumber> => {
    const q = new URLSearchParams({ 'filter[phone_number]': number });
    const found = await telnyx<{ data?: Array<{ id?: unknown }> }>('find_number', 'GET', `/phone_numbers?${q}`);
    const numberId = found?.data?.[0]?.id;
    if (typeof numberId !== 'string' || !numberId) {
      throw new ProviderError('Telnyx: number is not on this account yet (an order may still be pending)', 'telnyx', null, 'number_not_found');
    }
    if (opts.callControlAppId) {
      await telnyx('attach_voice', 'PATCH', `/phone_numbers/${enc(numberId)}`, { connection_id: opts.callControlAppId });
    }
    if (opts.messagingProfileId) {
      await telnyx('attach_messaging', 'PATCH', `/phone_numbers/${enc(numberId)}/messaging`, { messaging_profile_id: opts.messagingProfileId });
    }
    return { number, providerRefs: { numberId } };
  };

  return {
    async searchAvailable(query) {
      const q = new URLSearchParams();
      q.append('filter[country_code]', query.country);
      if (query.areaCode) q.append('filter[national_destination_code]', query.areaCode);
      q.append('filter[features][]', 'voice');
      q.append('filter[features][]', 'sms');
      q.append('filter[limit]', String(query.limit ?? 5));
      const res = await telnyx<{
        data?: Array<{ phone_number?: unknown; region_information?: Array<{ region_name?: unknown }>; cost_information?: { monthly_cost?: unknown } }>;
      }>('search_numbers', 'GET', `/available_phone_numbers?${q}`);
      return (res?.data ?? [])
        .filter((n) => typeof n.phone_number === 'string')
        .map(
          (n): AvailableNumber => ({
            number: n.phone_number as string,
            region: typeof n.region_information?.[0]?.region_name === 'string' ? (n.region_information[0].region_name as string) : null,
            monthlyCost: n.cost_information?.monthly_cost !== undefined ? String(n.cost_information.monthly_cost) : null,
          }),
        );
    },
    async purchase(number) {
      await telnyx('order_number', 'POST', '/number_orders', {
        phone_numbers: [{ phone_number: number }],
        ...(opts.callControlAppId ? { connection_id: opts.callControlAppId } : {}),
        ...(opts.messagingProfileId ? { messaging_profile_id: opts.messagingProfileId } : {}),
      });
      return attachExisting(number);
    },
    attachExisting,
    async release(line) {
      const numberId = line.providerRefs.numberId;
      if (!numberId) throw new ProviderError('Telnyx release: line has no numberId ref', 'telnyx', null, 'missing_ref');
      await telnyx('release_number', 'DELETE', `/phone_numbers/${enc(numberId)}`);
    },
    async createBrowserCredential(line) {
      if (!opts.credentialConnectionId) {
        throw new ProviderError('Telnyx: TELNYX_CREDENTIAL_CONNECTION_ID is not configured', 'telnyx', null, 'not_configured');
      }
      const res = await telnyx<{ data?: { id?: unknown; sip_username?: unknown } }>('create_credential', 'POST', '/telephony_credentials', {
        connection_id: opts.credentialConnectionId,
        name: `line-${line.id}`,
      });
      const id = res?.data?.id;
      const sip = res?.data?.sip_username;
      if (typeof id !== 'string' || typeof sip !== 'string') {
        throw new ProviderError('Telnyx create_credential: response had no id / sip_username', 'telnyx', null, 'bad_response');
      }
      return { webrtcCredentialId: id, sipUsername: sip };
    },
  };
}

export function createTelnyxAdapter(opts: TelnyxAdapterOptions): ProviderAdapter {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => new Date());
  const telnyx = createTelnyxHttp({ apiKey: opts.apiKey, apiBaseUrl: opts.apiBaseUrl, fetchImpl });
  return {
    id: 'telnyx',
    displayName: 'Telnyx',
    calls: createCalls(telnyx, opts),
    webrtc: createWebRtc(telnyx, now),
    sms: createSms(telnyx, opts),
    recordings: createRecordings(fetchImpl),
    webhooks: createTelnyxWebhooks({ webhookPublicKey: opts.webhookPublicKey, now }),
    numbers: createNumbers(telnyx, opts),
  };
}
