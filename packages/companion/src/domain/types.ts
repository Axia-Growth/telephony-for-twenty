/**
 * Provider-agnostic domain types shared by every module in the companion.
 *
 * Nothing in here may name a specific telephony vendor. Vendor-specific ids
 * (number ids, connection ids, credential ids, ...) live in
 * `PhoneLine.providerRefs` as opaque strings that only the matching provider
 * adapter interprets.
 */

/** Identifier of a provider adapter, e.g. "telnyx". Future: "twilio", "vonage". */
export type ProviderId = string;

/** E.164 phone number, e.g. "+15555550100". */
export type E164 = string;

export type LineStatus = 'active' | 'suspended';

/**
 * A phone number assigned to one Twenty workspace member (the "rep").
 * Calls and texts from that member go out from `number`.
 */
export interface PhoneLine {
  id: string;
  /** Twenty workspace member id that owns this line. */
  memberId: string;
  memberEmail: string | null;
  displayName: string | null;
  /** The line's own number (caller ID for outbound calls and texts). */
  number: E164;
  /** Optional mobile number used by the cell-bridge calling mode and as a ring fallback. */
  cellNumber: E164 | null;
  provider: ProviderId;
  /** Opaque provider-specific references (see the provider adapter's docs). */
  providerRefs: Record<string, string>;
  status: LineStatus;
  createdAt: string;
  updatedAt: string;
}

export type Direction = 'inbound' | 'outbound';

/**
 * How a call reaches the rep:
 * - `browser`: the rep talks through the companion's browser dialer (WebRTC).
 * - `cell_bridge`: the companion rings the rep's cell first, then dials the lead.
 */
export type CallChannel = 'browser' | 'cell_bridge';

export const CALL_STATES = [
  'rep_dialing',
  'rep_answered',
  'rep_confirming',
  'prospect_dialing',
  'announcing',
  'bridged',
  'browser_dialing',
  'browser_ringing',
  'browser_live',
  'voicemail',
  'ended',
] as const;
export type CallState = (typeof CALL_STATES)[number];

export const CALL_OUTCOMES = [
  'completed',
  'rep_no_answer',
  'rep_busy',
  'rep_voicemail',
  'rep_declined',
  'rep_hung_up',
  'prospect_no_answer',
  'prospect_busy',
  'prospect_voicemail',
  'prospect_hung_up',
  'voicemail_left',
  'blocked_do_not_contact',
  'blocked_calling_hours',
  'failed',
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/** Which leg of a call a provider event belongs to. */
export type Leg = 'rep' | 'prospect' | 'browser';

export interface Call {
  id: string;
  lineId: string;
  provider: ProviderId;
  direction: Direction;
  channel: CallChannel;
  state: CallState;
  outcome: CallOutcome | null;
  /** The lead's number. */
  prospectNumber: E164;
  /** The line's number at the time of the call. */
  repNumber: E164;
  /** Twenty person id, when known. */
  personId: string | null;
  /** Provider call-leg ids. */
  repLegId: string | null;
  prospectLegId: string | null;
  browserLegId: string | null;
  startedAt: string;
  answeredAt: string | null;
  bridgedAt: string | null;
  endedAt: string | null;
  talkSeconds: number | null;
  endCause: string | null;
  /** Key of the stored recording in the RecordingStore. */
  recordingKey: string | null;
  /** True when the inbound caller left a voicemail (recordingKey holds it). */
  isVoicemail: boolean;
  voicemailHeardAt: string | null;
  transcript: string | null;
  transcriptStatus: 'none' | 'pending' | 'done' | 'failed';
  /** Twenty phoneCall record id once synced. */
  twentyRecordId: string | null;
  twentySyncedAt: string | null;
  /** When the lead's leg answered (outbound) or the caller was answered (inbound). */
  prospectAnsweredAt: string | null;
  /** Answering-machine detection result on the rep's cell leg (cell bridge). */
  repMachineDetection: string | null;
  /** Answering-machine detection result on the lead's leg. */
  prospectMachineDetection: string | null;
  /** When voicemail recording began (inbound voicemail fallback). */
  voicemailStartedAt: string | null;
  /** Hang-up cause the rep's browser reported (POST /api/calls/:id/end). */
  browserEndCause: string | null;
  /** Last error when a provider command failed. */
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SmsStatus =
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'failed'
  | 'received'
  | 'blocked';

export interface SmsMessage {
  id: string;
  lineId: string;
  provider: ProviderId;
  direction: Direction;
  /** The lead's number. */
  prospectNumber: E164;
  /** The line's number. */
  repNumber: E164;
  body: string;
  status: SmsStatus;
  providerMessageId: string | null;
  errorCode: string | null;
  personId: string | null;
  /** Set on inbound STOP / HELP / START keyword messages. */
  keyword: 'STOP' | 'HELP' | 'START' | null;
  twentyRecordId: string | null;
  twentySyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VoicemailGreeting {
  memberId: string;
  /** Key in the RecordingStore. */
  audioKey: string;
  durationSeconds: number;
  contentType: string;
  updatedAt: string;
}

/** A number that asked not to be contacted (SMS STOP or a manual opt-out). */
export interface OptOut {
  number: E164;
  channel: 'sms' | 'all';
  source: 'keyword' | 'manual' | 'import';
  createdAt: string;
}
