/**
 * The companion's view of the Twenty workspace. The companion is the ONLY
 * writer of phoneCall / smsMessage / conversation records; it authenticates
 * to Twenty with an API key from its own environment (never shipped in the
 * Twenty app).
 *
 * Field names here must match packages/twenty-app/src/objects/*.object.ts.
 * See docs/data-model.md.
 */

import type { Call, E164, PhoneLine, SmsMessage } from '../domain/types.js';

/** A Twenty workspace member, as proven by an application access token. */
export interface TwentyMember {
  workspaceId: string;
  workspaceMemberId: string;
  userId: string;
  email: string | null;
}

export interface TwentyPerson {
  id: string;
  name: string;
  phones: E164[];
  /** IANA zone if the workspace stores one on the person (optional custom field). */
  timeZone: string | null;
  city: string | null;
  companyName: string | null;
}

export interface TwentyClient {
  findPersonByPhone(number: E164): Promise<TwentyPerson | null>;
  getPerson(personId: string): Promise<TwentyPerson | null>;
  /** Create or update the phoneCall record for this call. Returns the Twenty record id. */
  upsertPhoneCall(call: Call, line: PhoneLine, extras: { recordingUrl: string | null }): Promise<string>;
  /** Create or update the smsMessage record. Returns the Twenty record id. */
  upsertSmsMessage(message: SmsMessage, line: PhoneLine): Promise<string>;
  /** Create or update the conversation (one per line + lead) and bump its last activity. */
  touchConversation(input: {
    line: PhoneLine;
    prospectNumber: E164;
    personId: string | null;
    channel: 'CALL' | 'SMS';
    preview: string;
    at: string;
    unread: boolean;
  }): Promise<string>;
}

/** Verifies a Twenty application access token (sent by the Twenty app's front components). */
export interface TwentyAuth {
  authenticate(authorizationHeader: string | null): Promise<
    { ok: true; member: TwentyMember } | { ok: false; status: 401 | 403 | 503; error: string }
  >;
}
