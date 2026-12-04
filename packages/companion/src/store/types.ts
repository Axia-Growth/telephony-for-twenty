/**
 * Persistence interface. Two implementations ship in v0.1:
 *   - `createMemoryStore()` (src/store/memory.ts): tests and local demos.
 *   - `createPostgresStore()` (src/store/postgres.ts): production, schema in
 *     packages/companion/migrations/*.sql.
 */

import type {
  Call,
  E164,
  OptOut,
  PhoneLine,
  SmsMessage,
  VoicemailGreeting,
} from '../domain/types.js';

export type NewCall = Omit<Call, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };
export type CallPatch = Partial<Omit<Call, 'id' | 'createdAt'>>;
export type NewSmsMessage = Omit<SmsMessage, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };
export type SmsPatch = Partial<Omit<SmsMessage, 'id' | 'createdAt'>>;
export type NewPhoneLine = Omit<PhoneLine, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };

export interface Store {
  lines: {
    get(id: string): Promise<PhoneLine | null>;
    getByNumber(number: E164): Promise<PhoneLine | null>;
    getByMember(memberId: string): Promise<PhoneLine | null>;
    /** Match a browser-originated call to a line by a provider connection/credential ref value. */
    getByProviderRef(key: string, value: string): Promise<PhoneLine | null>;
    list(): Promise<PhoneLine[]>;
    upsert(line: NewPhoneLine): Promise<PhoneLine>;
  };
  calls: {
    create(call: NewCall): Promise<Call>;
    get(id: string): Promise<Call | null>;
    getByLegId(legId: string): Promise<Call | null>;
    update(id: string, patch: CallPatch): Promise<Call>;
    /** Calls that ended but are not yet written to Twenty. */
    listUnsynced(limit: number): Promise<Call[]>;
    /** Voicemails for these lines, newest first. */
    listVoicemails(lineIds: string[], opts: { since: string; limit: number }): Promise<Call[]>;
    listForProspect(prospectNumber: E164, limit: number): Promise<Call[]>;
  };
  sms: {
    insert(message: NewSmsMessage): Promise<SmsMessage>;
    get(id: string): Promise<SmsMessage | null>;
    getByProviderMessageId(providerMessageId: string): Promise<SmsMessage | null>;
    update(id: string, patch: SmsPatch): Promise<SmsMessage>;
    listThread(lineNumber: E164, prospectNumber: E164, limit: number): Promise<SmsMessage[]>;
    listUnsynced(limit: number): Promise<SmsMessage[]>;
  };
  optOuts: {
    get(number: E164): Promise<OptOut | null>;
    add(optOut: Omit<OptOut, 'createdAt'>): Promise<OptOut>;
    remove(number: E164): Promise<void>;
  };
  greetings: {
    get(memberId: string): Promise<VoicemailGreeting | null>;
    put(greeting: VoicemailGreeting): Promise<VoicemailGreeting>;
    remove(memberId: string): Promise<void>;
  };
  /** Webhook de-duplication: returns false if this event id was already seen. */
  markEventSeen(eventId: string): Promise<boolean>;
  /** Undo markEventSeen when processing failed, so the provider's retry is processed. */
  forgetEvent(eventId: string): Promise<void>;
  close(): Promise<void>;
}
