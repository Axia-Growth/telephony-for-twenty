/**
 * SMS: outbound send with compliance gates, inbound handling with
 * STOP / HELP / START, delivery receipts, and Twenty sync.
 *
 * Outbound gate order (every gate fails closed):
 *   1. the member has an active line            -> no_line
 *   2. the number normalizes to E.164           -> invalid_number
 *   3. not texting the line's own number        -> self_contact
 *   4. the message body is valid                -> invalid_body
 *   5. not opted out / not on a DNC list        -> blocked_opted_out | blocked_do_not_contact | blocked_check_failed
 *   6. inside calling hours in the lead's zone  -> blocked_calling_hours | unknown_time_zone
 * then: persist (queued) -> provider send -> persist result -> Twenty sync.
 *
 * Twenty sync is best-effort: a Twenty outage never fails a send or loses an
 * inbound message; unsynced rows keep twentySyncedAt = null for the sweep.
 */

import { checkCallingHours } from '../compliance/calling-hours.js';
import type { DoNotContactCheck, DoNotContactDecision } from '../compliance/types.js';
import type { CompanionConfig } from '../config.js';
import { isSameNumber, toE164 } from '../domain/phone.js';
import type { E164, PhoneLine, SmsMessage, SmsStatus } from '../domain/types.js';
import { consoleLogger, type Logger } from '../log.js';
import { ProviderError, type ProviderAdapter, type ProviderSmsEvent } from '../providers/types.js';
import type { Store } from '../store/types.js';
import type { TwentyClient, TwentyMember } from '../twenty/types.js';
import { classifyKeyword, keywordReply, type SmsKeyword } from './keywords.js';

export interface SmsDeps {
  store: Store;
  provider: ProviderAdapter;
  twenty: TwentyClient;
  dnc: DoNotContactCheck;
  config: CompanionConfig;
  now?: () => Date;
  log?: Logger;
}

export type SendSmsResult =
  | { ok: true; message: SmsMessage }
  | { ok: false; status: number; error: string; detail?: string; nextAllowedAt?: string | null };

/** Carriers concatenate up to ~10 segments; refuse anything longer. */
export const MAX_SMS_LENGTH = 1600;

const nowIso = (deps: SmsDeps) => (deps.now?.() ?? new Date()).toISOString();
const logger = (deps: SmsDeps) => deps.log ?? consoleLogger;
const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

function dncFailure(decision: Exclude<DoNotContactDecision, { allowed: true }>): SendSmsResult {
  switch (decision.reason) {
    case 'opted_out':
      return { ok: false, status: 403, error: 'blocked_opted_out', detail: decision.detail };
    case 'listed':
      return { ok: false, status: 403, error: 'blocked_do_not_contact', detail: decision.detail };
    default:
      return { ok: false, status: 503, error: 'blocked_check_failed', detail: decision.detail };
  }
}

function statusCallbackUrl(deps: SmsDeps): string {
  return `${deps.config.publicBaseUrl}/webhooks/${encodeURIComponent(deps.provider.id)}`;
}

async function personTimeZone(personId: string | null, deps: SmsDeps): Promise<string | null> {
  if (!personId) return null;
  try {
    return (await deps.twenty.getPerson(personId))?.timeZone ?? null;
  } catch (err) {
    logger(deps).warn('sms: person lookup for time zone failed', { error: errMsg(err) });
    return null;
  }
}

async function findPersonId(number: E164, deps: SmsDeps): Promise<string | null> {
  try {
    return (await deps.twenty.findPersonByPhone(number))?.id ?? null;
  } catch (err) {
    logger(deps).warn('sms: person match by phone failed', { error: errMsg(err) });
    return null;
  }
}

/**
 * Write a message to Twenty (smsMessage upsert) and, the first time a message
 * is synced, bump its conversation. Never throws.
 */
export async function syncSmsMessage(
  message: SmsMessage,
  deps: SmsDeps,
  opts: { touchConversation?: boolean } = {},
): Promise<SmsMessage> {
  try {
    const line = await deps.store.lines.get(message.lineId);
    if (!line) return message;
    const firstSync = message.twentyRecordId === null;
    const recordId = await deps.twenty.upsertSmsMessage(message, line);
    if (firstSync && opts.touchConversation !== false) {
      await deps.twenty.touchConversation({
        line,
        prospectNumber: message.prospectNumber,
        personId: message.personId,
        channel: 'SMS',
        preview: message.body.slice(0, 120),
        at: message.createdAt,
        unread: message.direction === 'inbound',
      });
    }
    return await deps.store.sms.update(message.id, { twentyRecordId: recordId, twentySyncedAt: nowIso(deps) });
  } catch (err) {
    logger(deps).warn('sms: Twenty sync failed; left for the sweep', { messageId: message.id, error: errMsg(err) });
    return message;
  }
}

/** Persist + send one outbound text. Gates must already have passed. */
async function deliver(
  line: PhoneLine,
  to: E164,
  text: string,
  personId: string | null,
  deps: SmsDeps,
): Promise<{ message: SmsMessage; error: ProviderError | Error | null }> {
  let message = await deps.store.sms.insert({
    lineId: line.id,
    provider: deps.provider.id,
    direction: 'outbound',
    prospectNumber: to,
    repNumber: line.number,
    body: text,
    status: 'queued',
    providerMessageId: null,
    errorCode: null,
    personId,
    keyword: null,
    twentyRecordId: null,
    twentySyncedAt: null,
  });
  try {
    const sent = await deps.provider.sms.send({ from: line.number, to, text, line, statusCallbackUrl: statusCallbackUrl(deps) });
    message = await deps.store.sms.update(message.id, { providerMessageId: sent.providerMessageId, status: sent.status });
    return { message, error: null };
  } catch (err) {
    const code = err instanceof ProviderError ? (err.code ?? (err.status ? `http_${err.status}` : 'provider_error')) : 'provider_error';
    message = await deps.store.sms.update(message.id, { status: 'failed', errorCode: code });
    return { message, error: err instanceof Error ? err : new Error(String(err)) };
  }
}

export async function sendSms(
  member: TwentyMember,
  input: { to: string; text: string; personId?: string | null },
  deps: SmsDeps,
): Promise<SendSmsResult> {
  const line = await deps.store.lines.getByMember(member.workspaceMemberId);
  if (!line || line.status !== 'active') return { ok: false, status: 403, error: 'no_line', detail: 'No active phone line is assigned to you' };

  const to = toE164(input.to);
  if (!to) return { ok: false, status: 400, error: 'invalid_number' };
  if (isSameNumber(to, line.number)) return { ok: false, status: 400, error: 'self_contact' };

  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) return { ok: false, status: 400, error: 'invalid_body', detail: 'Message is empty' };
  if (text.length > MAX_SMS_LENGTH) return { ok: false, status: 400, error: 'invalid_body', detail: `Message is longer than ${MAX_SMS_LENGTH} characters` };

  let personId = input.personId ?? null;

  // Opt-out list directly, then the configured do-not-contact check. Both fail closed.
  let decision: DoNotContactDecision;
  try {
    const optOut = await deps.store.optOuts.get(to);
    decision = optOut ? { allowed: false, reason: 'opted_out', detail: `opted out (${optOut.source})` } : await deps.dnc.check({ number: to, channel: 'sms', personId });
  } catch (err) {
    decision = { allowed: false, reason: 'check_failed', detail: errMsg(err) };
  }
  if (!decision.allowed) return dncFailure(decision);

  const hours = checkCallingHours(
    { number: to, timeZone: await personTimeZone(personId, deps), now: deps.now?.() ?? new Date() },
    deps.config.compliance.callingHours,
  );
  if (!hours.allowed) {
    return {
      ok: false,
      status: 403,
      error: hours.reason === 'unknown_time_zone' ? 'unknown_time_zone' : 'blocked_calling_hours',
      detail: hours.localTime ? `Lead local time ${hours.localTime} (${hours.timeZone})` : undefined,
      nextAllowedAt: hours.nextAllowedAt,
    };
  }

  personId ??= await findPersonId(to, deps);

  const { message, error } = await deliver(line, to, text, personId, deps);
  if (error) {
    logger(deps).warn('sms: provider send failed', { messageId: message.id, code: message.errorCode });
    await syncSmsMessage(message, deps);
    return { ok: false, status: 502, error: 'provider_error', detail: error.message };
  }
  return { ok: true, message: await syncSmsMessage(message, deps) };
}

/** Auto-reply to a keyword. Bypasses DNC and calling hours by design (CTIA requires the reply). */
async function sendKeywordReply(line: PhoneLine, to: E164, keyword: SmsKeyword, personId: string | null, deps: SmsDeps): Promise<void> {
  const text = keywordReply(keyword, { brandName: deps.config.compliance.smsBrandName, helpContact: deps.config.compliance.smsHelpContact });
  try {
    const { message, error } = await deliver(line, to, text, personId, deps);
    if (error) logger(deps).warn('sms: keyword auto-reply failed', { keyword, code: message.errorCode });
    // An auto-reply must not mark the conversation read.
    await syncSmsMessage(message, deps, { touchConversation: false });
  } catch (err) {
    logger(deps).error('sms: keyword auto-reply could not be recorded', { keyword, error: errMsg(err) });
  }
}

async function handleInbound(event: ProviderSmsEvent, deps: SmsDeps): Promise<void> {
  const to = toE164(event.to) ?? event.to;
  const from = toE164(event.from) ?? event.from;
  // Any status: a suspended line still owns the number the lead texted.
  const line = await deps.store.lines.getByNumber(to);
  if (!line) {
    logger(deps).warn('sms: inbound text to a number with no line; ignored', { eventId: event.eventId });
    return;
  }
  if (await deps.store.sms.getByProviderMessageId(event.providerMessageId)) return;

  const keyword = classifyKeyword(event.text);
  // Opt-out changes happen BEFORE the message is stored: if they fail, the
  // webhook errors, the provider retries, and the retry is not de-duplicated.
  if (keyword === 'STOP') await deps.store.optOuts.add({ number: from, channel: 'sms', source: 'keyword' });
  if (keyword === 'START') await deps.store.optOuts.remove(from);

  const personId = await findPersonId(from, deps);
  const message = await deps.store.sms.insert({
    lineId: line.id,
    provider: deps.provider.id,
    direction: 'inbound',
    prospectNumber: from,
    repNumber: line.number,
    body: event.text,
    status: 'received',
    providerMessageId: event.providerMessageId,
    errorCode: null,
    personId,
    keyword,
    twentyRecordId: null,
    twentySyncedAt: null,
  });
  await syncSmsMessage(message, deps);

  if (keyword) await sendKeywordReply(line, from, keyword, personId, deps);
}

const STATUS_RANK: Record<SmsStatus, number> = { queued: 0, sent: 1, delivered: 2, failed: 2, received: 2, blocked: 2 };

async function handleStatus(event: ProviderSmsEvent, deps: SmsDeps): Promise<void> {
  const message = await deps.store.sms.getByProviderMessageId(event.providerMessageId);
  if (!message) return;
  const next: SmsStatus = event.kind === 'sms.delivered' ? 'delivered' : event.kind === 'sms.failed' ? 'failed' : 'sent';
  // Receipts can arrive out of order: never regress a terminal status.
  if (STATUS_RANK[next] <= STATUS_RANK[message.status]) return;
  const updated = await deps.store.sms.update(message.id, {
    status: next,
    ...(next === 'failed' ? { errorCode: event.errorCode ?? 'delivery_failed' } : {}),
  });
  await syncSmsMessage(updated, deps, { touchConversation: false });
}

/** Apply one normalized SMS webhook event. Throws only when a retry is needed. */
export async function handleSmsEvent(event: ProviderSmsEvent, deps: SmsDeps): Promise<void> {
  if (event.kind === 'sms.received') return handleInbound(event, deps);
  return handleStatus(event, deps);
}
