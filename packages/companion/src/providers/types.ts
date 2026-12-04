/**
 * The provider adapter interface.
 *
 * Every telephony vendor (Telnyx today; Twilio and Vonage on the roadmap) is
 * wrapped in ONE object implementing `ProviderAdapter`. The rest of the
 * companion only talks to this interface and to the normalized events below:
 * it never calls a vendor API or parses a vendor payload directly.
 *
 * Six capability groups:
 *   calls     call control (dial, answer, bridge, speak, play, record, ...)
 *   webrtc    short-lived client tokens for the browser dialer
 *   sms       outbound send (inbound arrives through `webhooks`)
 *   recordings  download a finished recording from the provider
 *   webhooks  verify signatures and normalize inbound webhook payloads
 *   numbers   number search / purchase / release and browser credentials
 *
 * To add a provider: implement this interface under `src/providers/<id>/`,
 * register it in `src/providers/registry.ts`, and add a contract test that
 * runs `providerContractSuite` (src/providers/contract.ts) against it.
 */

import type { E164, PhoneLine, ProviderId } from '../domain/types.js';

// ───────────────────────────── calls ─────────────────────────────

/**
 * Opaque state the companion attaches to a call leg when it starts or answers
 * it. The provider must echo it back on every event for that leg
 * (`ProviderCallEvent.correlation`). Adapters encode it however their vendor
 * allows (Telnyx: base64 `client_state`).
 */
export interface LegCorrelation {
  callId: string;
  leg: 'rep' | 'prospect' | 'browser';
}

export interface DialRequest {
  from: E164;
  /** E.164 number, or a provider SIP URI for a browser leg (see `WebRtcProvider.browserDialTarget`). */
  to: string;
  line: PhoneLine;
  correlation: LegCorrelation;
  /** Ring timeout in seconds. */
  timeoutSecs?: number;
  /** Ask the provider to run answering-machine detection on this leg. */
  answeringMachineDetection?: boolean;
  /** Display name shown to the callee when the provider supports it. */
  fromDisplayName?: string;
  /** Extra SIP headers (name -> value). Adapters may prefix or drop unsupported names. */
  customHeaders?: Record<string, string>;
  /**
   * Optional idempotency key (e.g. `<callId>:<step>`). Adapters whose vendor
   * supports it pass it through so a retried webhook handler cannot dial twice.
   */
  idempotencyKey?: string;
}

export interface GatherRequest {
  prompt: string;
  maxDigits: number;
  timeoutMs: number;
  validDigits?: string;
}

export interface RecordRequest {
  channels: 'single' | 'dual';
  /** Play a beep before recording starts (voicemail). */
  beep?: boolean;
  /** Stop after this many seconds (voicemail). */
  maxLengthSecs?: number;
}

export interface CallControl {
  /** Start a new outbound leg. Resolves with the provider's leg id. */
  dial(req: DialRequest): Promise<{ legId: string }>;
  answer(legId: string, correlation: LegCorrelation): Promise<void>;
  hangup(legId: string): Promise<void>;
  /** Connect two live legs. */
  bridge(legId: string, otherLegId: string): Promise<void>;
  /** Text-to-speech into a leg. */
  speak(legId: string, text: string): Promise<void>;
  /** Play an audio file (https URL the provider can fetch) into a leg. */
  playAudio(legId: string, audioUrl: string): Promise<void>;
  /** Speak a prompt and collect DTMF digits (reported as a `call.gather_ended` event). */
  gather(legId: string, req: GatherRequest): Promise<void>;
  startRecording(legId: string, req: RecordRequest): Promise<void>;
  stopRecording(legId: string): Promise<void>;
  /** Blind-transfer a live leg to another number. */
  transfer(legId: string, to: E164, from: E164): Promise<void>;
  /** Send DTMF tones out of a leg (dial pad on an IVR). */
  sendDtmf(legId: string, digits: string): Promise<void>;
}

// ───────────────────────────── webrtc ─────────────────────────────

export interface WebRtcToken {
  /** Credential the browser SDK logs in with. Never log it. */
  token: string;
  expiresAt: string;
  /** Which browser client library the dialer page must load, e.g. "telnyx". */
  browserClient: string;
}

export interface WebRtcProvider {
  /** Mint a short-lived browser login token for this line. */
  issueClientToken(line: PhoneLine): Promise<WebRtcToken>;
  /**
   * The `to` value used when the companion rings the rep's browser for an
   * inbound call (e.g. a SIP URI), or null when the line has no browser credential.
   */
  browserDialTarget(line: PhoneLine): string | null;
}

// ───────────────────────────── sms ─────────────────────────────

export interface SendSmsRequest {
  from: E164;
  to: E164;
  text: string;
  line: PhoneLine;
  /** URL the provider should post delivery receipts to (optional). */
  statusCallbackUrl?: string;
}

export interface SendSmsResult {
  providerMessageId: string;
  status: 'queued' | 'sent';
}

export interface SmsProvider {
  send(req: SendSmsRequest): Promise<SendSmsResult>;
}

// ───────────────────────────── recordings ─────────────────────────────

export interface RecordingProvider {
  /**
   * Download a recording the provider reported in a `call.recording_saved`
   * event. Returns the audio bytes and their content type.
   */
  download(recordingUrl: string): Promise<{ bytes: Uint8Array; contentType: string }>;
}

// ───────────────────────────── webhooks ─────────────────────────────

export interface WebhookRequest {
  /** Exact raw request body. Signature checks must run on this, never on re-serialized JSON. */
  rawBody: string;
  /** Lower-cased header names. */
  headers: Record<string, string | undefined>;
  /** Full public URL the provider posted to (some vendors sign it). */
  url: string;
}

export type WebhookVerification = { ok: true } | { ok: false; reason: string };

export type CallEventKind =
  | 'call.initiated'
  | 'call.answered'
  | 'call.hangup'
  | 'call.bridged'
  | 'call.machine_detection'
  | 'call.gather_ended'
  | 'call.speak_ended'
  | 'call.playback_ended'
  | 'call.recording_saved'
  | 'call.dtmf';

export type MachineDetectionResult = 'human' | 'machine' | 'not_sure' | 'fax' | 'silence';

export interface ProviderCallEvent {
  type: 'call';
  kind: CallEventKind;
  /** Provider event id, used for de-duplication. */
  eventId: string;
  occurredAt: string;
  legId: string;
  /** The `LegCorrelation` the companion attached, if this leg was started or answered by it. */
  correlation: LegCorrelation | null;
  direction: 'inbound' | 'outbound' | null;
  from: string | null;
  to: string | null;
  /** Provider connection the leg belongs to (used to match browser-originated calls to a line). */
  connectionRef: string | null;
  hangupCause: string | null;
  /** Free-form cause reported by the browser SDK / SIP layer, if any. */
  hangupSource: string | null;
  machineDetection: MachineDetectionResult | null;
  digits: string | null;
  recordingUrl: string | null;
  recordingDurationSecs: number | null;
}

export type SmsEventKind = 'sms.received' | 'sms.sent' | 'sms.delivered' | 'sms.failed';

export interface ProviderSmsEvent {
  type: 'sms';
  kind: SmsEventKind;
  eventId: string;
  occurredAt: string;
  providerMessageId: string;
  from: E164;
  to: E164;
  text: string;
  errorCode: string | null;
}

export type ProviderEvent = ProviderCallEvent | ProviderSmsEvent;

export interface WebhookHandler {
  verify(req: WebhookRequest, now?: Date): Promise<WebhookVerification>;
  /** Normalize one webhook body. Returns null for event types the companion ignores. */
  parse(rawBody: string): ProviderEvent | null;
}

// ───────────────────────────── numbers ─────────────────────────────

export interface AvailableNumber {
  number: E164;
  region: string | null;
  monthlyCost: string | null;
}

export interface ProvisionedNumber {
  number: E164;
  /** Provider refs to store on the PhoneLine (merged into providerRefs). */
  providerRefs: Record<string, string>;
}

export interface NumberProvisioning {
  searchAvailable(query: { country: string; areaCode?: string; limit?: number }): Promise<AvailableNumber[]>;
  /** Buy a number and attach it to this deployment's voice + messaging configuration. */
  purchase(number: E164): Promise<ProvisionedNumber>;
  /** Attach a number the account already owns. */
  attachExisting(number: E164): Promise<ProvisionedNumber>;
  release(line: PhoneLine): Promise<void>;
  /** Create the browser-calling credential for a line. Returns refs to merge into providerRefs. */
  createBrowserCredential(line: PhoneLine): Promise<Record<string, string>>;
}

// ───────────────────────────── adapter ─────────────────────────────

export interface ProviderAdapter {
  readonly id: ProviderId;
  /** Human name for logs and docs, e.g. "Telnyx". */
  readonly displayName: string;
  readonly calls: CallControl;
  readonly webrtc: WebRtcProvider;
  readonly sms: SmsProvider;
  readonly recordings: RecordingProvider;
  readonly webhooks: WebhookHandler;
  readonly numbers: NumberProvisioning;
}

/** Thrown by adapters for a vendor API error. Never include credentials in `message`. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly provider: ProviderId,
    readonly status: number | null,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
