/**
 * Telnyx webhooks: Ed25519 signature verification and normalization of
 * Call Control + Messaging (API v2) payloads into provider-neutral events.
 *
 * Signature: Telnyx signs `${telnyx-timestamp}|${rawBody}` with Ed25519. The
 * `telnyx-signature-ed25519` header is base64 (64 bytes); the public key from
 * the Telnyx portal is base64 (32 raw bytes). Events older or newer than five
 * minutes are rejected (replay protection).
 */

import { createPublicKey, verify, type KeyObject } from 'node:crypto';

import type {
  CallEventKind,
  MachineDetectionResult,
  ProviderCallEvent,
  ProviderEvent,
  ProviderSmsEvent,
  WebhookHandler,
  WebhookRequest,
  WebhookVerification,
} from '../types.js';
import { decodeClientState } from './client-state.js';

export const WEBHOOK_MAX_AGE_SECONDS = 300;

// Minimal SPKI DER prefix for a raw 32-byte Ed25519 public key (OID 1.3.101.112).
const ED25519_SPKI_PREFIX = Buffer.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00]);

function publicKeyFromBase64(publicKeyB64: string): KeyObject | null {
  const raw = Buffer.from(publicKeyB64.trim(), 'base64');
  if (raw.length !== 32) return null;
  try {
    return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
  } catch {
    return null;
  }
}

export function verifyTelnyxSignature(
  req: Pick<WebhookRequest, 'rawBody' | 'headers'>,
  publicKeyB64: string,
  now: Date,
): WebhookVerification {
  if (!publicKeyB64) return { ok: false, reason: 'webhook_public_key_not_configured' };
  const signature = req.headers['telnyx-signature-ed25519'];
  const timestamp = req.headers['telnyx-timestamp'];
  if (!signature || !timestamp) return { ok: false, reason: 'missing_signature_headers' };
  if (!/^\d+$/.test(timestamp.trim())) return { ok: false, reason: 'invalid_timestamp' };
  const ts = Number(timestamp.trim());
  if (Math.abs(Math.floor(now.getTime() / 1000) - ts) > WEBHOOK_MAX_AGE_SECONDS) return { ok: false, reason: 'stale_timestamp' };
  const sig = Buffer.from(signature.trim(), 'base64');
  if (sig.length !== 64) return { ok: false, reason: 'malformed_signature' };
  const key = publicKeyFromBase64(publicKeyB64);
  if (!key) return { ok: false, reason: 'invalid_public_key' };
  try {
    const ok = verify(null, Buffer.from(`${timestamp.trim()}|${req.rawBody}`, 'utf8'), key, sig);
    return ok ? { ok: true } : { ok: false, reason: 'signature_mismatch' };
  } catch {
    return { ok: false, reason: 'signature_mismatch' };
  }
}

const CALL_EVENT_KINDS: Record<string, CallEventKind> = {
  'call.initiated': 'call.initiated',
  'call.answered': 'call.answered',
  'call.hangup': 'call.hangup',
  'call.bridged': 'call.bridged',
  'call.machine.detection.ended': 'call.machine_detection',
  'call.machine.premium.detection.ended': 'call.machine_detection',
  'call.gather.ended': 'call.gather_ended',
  'call.speak.ended': 'call.speak_ended',
  'call.playback.ended': 'call.playback_ended',
  'call.recording.saved': 'call.recording_saved',
  'call.dtmf.received': 'call.dtmf',
};

/** Map Telnyx AMD results (standard and premium) to the neutral set. */
export function machineDetectionResult(result: unknown): MachineDetectionResult {
  const r = String(result ?? '').toLowerCase();
  if (r.startsWith('human')) return 'human';
  if (r.startsWith('fax')) return 'fax';
  if (r === 'silence') return 'silence';
  if (r === 'machine' || r.startsWith('machine') || r === 'beep_detected') return 'machine';
  return 'not_sure';
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

function direction(v: unknown): 'inbound' | 'outbound' | null {
  if (v === 'incoming' || v === 'inbound') return 'inbound';
  if (v === 'outgoing' || v === 'outbound') return 'outbound';
  return null;
}

function secondsBetween(a: unknown, b: unknown): number | null {
  if (typeof a !== 'string' || typeof b !== 'string') return null;
  const ms = Date.parse(b) - Date.parse(a);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
}

function parseCallEvent(id: string, type: string, occurredAt: string, p: Record<string, unknown>): ProviderCallEvent | null {
  const kind = CALL_EVENT_KINDS[type];
  const legId = str(p.call_control_id);
  if (!kind || !legId) return null;
  const urls = (p.recording_urls ?? p.public_recording_urls) as { mp3?: unknown; wav?: unknown } | undefined;
  return {
    type: 'call',
    kind,
    eventId: id,
    occurredAt,
    legId,
    correlation: decodeClientState(p.client_state),
    direction: direction(p.direction),
    from: str(p.from),
    to: str(p.to),
    connectionRef: str(p.connection_id),
    hangupCause: str(p.hangup_cause),
    hangupSource: str(p.hangup_source) ?? str(p.sip_hangup_cause),
    machineDetection: kind === 'call.machine_detection' ? machineDetectionResult(p.result) : null,
    digits: kind === 'call.gather_ended' ? str(p.digits) : kind === 'call.dtmf' ? str(p.digit) : null,
    recordingUrl: kind === 'call.recording_saved' ? (str(urls?.mp3) ?? str(urls?.wav)) : null,
    recordingDurationSecs:
      kind === 'call.recording_saved'
        ? (typeof p.duration_secs === 'number' ? p.duration_secs : secondsBetween(p.recording_started_at, p.recording_ended_at))
        : null,
  };
}

interface TelnyxMessagePayload {
  id?: unknown;
  text?: unknown;
  from?: { phone_number?: unknown };
  to?: Array<{ phone_number?: unknown; status?: unknown }>;
  errors?: Array<{ code?: unknown }>;
}

function parseSmsEvent(id: string, type: string, occurredAt: string, p: TelnyxMessagePayload): ProviderSmsEvent | null {
  const providerMessageId = str(p.id);
  const from = str(p.from?.phone_number);
  const recipient = Array.isArray(p.to) ? p.to[0] : undefined;
  const to = str(recipient?.phone_number);
  if (!providerMessageId || !from || !to) return null;
  const base = { type: 'sms' as const, eventId: id, occurredAt, providerMessageId, from, to, text: typeof p.text === 'string' ? p.text : '' };
  const firstError = Array.isArray(p.errors) ? p.errors[0] : undefined;
  const errorCode = firstError?.code !== undefined && firstError?.code !== null ? String(firstError.code) : null;
  switch (type) {
    case 'message.received':
      return { ...base, kind: 'sms.received', errorCode: null };
    case 'message.sent':
      return { ...base, kind: 'sms.sent', errorCode: null };
    case 'message.finalized': {
      const status = str(recipient?.status);
      if (status === 'delivered') return { ...base, kind: 'sms.delivered', errorCode: null };
      // No carrier receipt: the text usually landed; keep it "sent" rather than reporting a failure.
      if (status === 'delivery_unconfirmed') return { ...base, kind: 'sms.sent', errorCode: null };
      return { ...base, kind: 'sms.failed', errorCode: errorCode ?? (status ? `status:${status}` : null) };
    }
    default:
      return null;
  }
}

/** Normalize one Telnyx webhook body (`{ data: { id, event_type, occurred_at, payload } }`). */
export function parseTelnyxWebhook(rawBody: string): ProviderEvent | null {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const data = (body as { data?: unknown } | null)?.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') return null;
  const id = str(data.id);
  const type = str(data.event_type);
  if (!id || !type) return null;
  const occurredAt = str(data.occurred_at) ?? new Date().toISOString();
  const payload = (data.payload && typeof data.payload === 'object' ? data.payload : {}) as Record<string, unknown>;
  if (type.startsWith('call.')) return parseCallEvent(id, type, occurredAt, payload);
  if (type.startsWith('message.')) return parseSmsEvent(id, type, occurredAt, payload as TelnyxMessagePayload);
  return null;
}

export function createTelnyxWebhooks(opts: { webhookPublicKey: string; now: () => Date }): WebhookHandler {
  return {
    async verify(req, now) {
      return verifyTelnyxSignature(req, opts.webhookPublicKey, now ?? opts.now());
    },
    parse: parseTelnyxWebhook,
  };
}
