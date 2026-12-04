/**
 * TwentyClient over the Twenty REST API (`<apiUrl>/rest/...`), authenticated
 * with the companion's own API key. Field names match docs/data-model.md and
 * packages/twenty-app/src/objects/*.object.ts.
 *
 * Upserts are keyed on the unique external id fields (externalCallId,
 * externalMessageId, externalConversationKey): find → PATCH, else POST, and
 * on a create race re-find and PATCH.
 */

import type { Call, CallOutcome, E164, PhoneLine, SmsMessage } from '../domain/types.js';
import type { TwentyClient, TwentyPerson } from './types.js';

type Row = Record<string, unknown>;

export function formatDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) return '0s';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

const OUTCOME_LABEL: Record<CallOutcome, string> = {
  completed: 'Connected',
  rep_no_answer: 'Rep did not answer',
  rep_busy: 'Rep busy',
  rep_voicemail: 'Rep voicemail',
  rep_declined: 'Rep declined',
  rep_hung_up: 'Rep hung up',
  prospect_no_answer: 'No answer',
  prospect_busy: 'Busy',
  prospect_voicemail: 'Voicemail',
  prospect_hung_up: 'Hung up',
  voicemail_left: 'Voicemail left',
  blocked_do_not_contact: 'Blocked (do not contact)',
  blocked_calling_hours: 'Blocked (calling hours)',
  failed: 'Failed',
};

export function callSummary(call: Call): string {
  const dir = call.direction === 'inbound' ? 'Inbound call' : 'Outbound call';
  if (!call.outcome) return `${dir} · In progress`;
  return `${dir} · ${formatDuration(call.talkSeconds)} · ${OUTCOME_LABEL[call.outcome]}`;
}

export function phoneCallRecord(call: Call, line: PhoneLine, recordingUrl: string | null): Row {
  const record: Row = {
    name: callSummary(call),
    provider: call.provider,
    direction: call.direction.toUpperCase(),
    channel: call.channel.toUpperCase(),
    outcome: call.outcome ? call.outcome.toUpperCase() : 'IN_PROGRESS',
    startedAt: call.startedAt,
    endedAt: call.endedAt,
    talkSeconds: call.talkSeconds ?? 0,
    repNumber: call.repNumber,
    prospectNumber: call.prospectNumber,
    isVoicemail: call.isVoicemail,
    transcript: call.transcript ?? '',
    externalCallId: call.id,
    repId: line.memberId,
  };
  if (recordingUrl) record.recordingUrl = { primaryLinkUrl: recordingUrl, primaryLinkLabel: 'Recording' };
  if (call.personId) record.personId = call.personId;
  return record;
}

export function smsMessageRecord(message: SmsMessage, line: PhoneLine): Row {
  const record: Row = {
    name: message.body.length > 80 ? `${message.body.slice(0, 77)}...` : message.body,
    provider: message.provider,
    direction: message.direction.toUpperCase(),
    status: message.status.toUpperCase(),
    body: message.body,
    repNumber: message.repNumber,
    prospectNumber: message.prospectNumber,
    sentAt: message.createdAt,
    externalMessageId: message.id,
    repId: line.memberId,
  };
  if (message.keyword) record.keyword = message.keyword;
  if (message.personId) record.personId = message.personId;
  return record;
}

/** National significant number for a +1 number, else the digits without "+" (how Twenty stores phones). */
function nationalNumber(e164: E164): string {
  const digits = e164.replace(/\D/g, '');
  return e164.startsWith('+1') && digits.length === 11 ? digits.slice(1) : digits;
}

function toPerson(row: Row): TwentyPerson {
  const name = row.name as { firstName?: string; lastName?: string } | undefined;
  const phones = row.phones as
    | { primaryPhoneNumber?: string; primaryPhoneCallingCode?: string; additionalPhones?: Array<{ number?: string; callingCode?: string }> | null }
    | undefined;
  const list: string[] = [];
  const push = (num?: string, cc?: string) => {
    if (!num) return;
    const digits = num.replace(/\D/g, '');
    if (!digits) return;
    if (num.trim().startsWith('+')) list.push(`+${digits}`);
    else list.push(`${cc && cc.startsWith('+') ? cc : '+1'}${digits}`);
  };
  push(phones?.primaryPhoneNumber, phones?.primaryPhoneCallingCode);
  for (const p of phones?.additionalPhones ?? []) push(p.number, p.callingCode);
  const company = row.company as { name?: string } | undefined;
  const city = typeof row.city === 'string' && row.city ? row.city : null;
  return {
    id: String(row.id),
    name: [name?.firstName, name?.lastName].filter(Boolean).join(' '),
    phones: list,
    timeZone: typeof row.timeZone === 'string' && row.timeZone ? row.timeZone : null,
    city,
    companyName: typeof company?.name === 'string' && company.name ? company.name : null,
  };
}

export function createTwentyClient(opts: { apiUrl: string; apiKey: string; fetchImpl?: typeof fetch }): TwentyClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = `${opts.apiUrl.replace(/\/+$/, '')}/rest`;

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetchImpl(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Twenty ${init.method ?? 'GET'} ${path.split('?')[0]} -> HTTP ${res.status}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  const first = <T>(body: { data?: Record<string, T> }): T | undefined => (body.data ? Object.values(body.data)[0] : undefined);

  async function list(plural: string, filter: string, limit = 1, depth?: number): Promise<Row[]> {
    const qs = new URLSearchParams({ filter, limit: String(limit) });
    if (depth !== undefined) qs.set('depth', String(depth));
    return first(await request<{ data?: Record<string, Row[]> }>(`/${plural}?${qs}`)) ?? [];
  }

  async function upsert(plural: string, key: string, record: Row): Promise<string> {
    const keyValue = String(record[key]).replace(/"/g, '');
    const find = async () => (await list(plural, `${key}[eq]:"${keyValue}"`))[0];
    const patch = async (id: string) => {
      await request(`/${plural}/${id}`, { method: 'PATCH', body: JSON.stringify(record) });
      return id;
    };
    const existing = await find();
    if (existing) return patch(String(existing.id));
    try {
      const created = first(await request<{ data?: Record<string, { id?: string }> }>(`/${plural}`, { method: 'POST', body: JSON.stringify(record) }));
      if (!created?.id) throw new Error(`Twenty ${plural} create returned no id`);
      return created.id;
    } catch (err) {
      const raced = await find();
      if (raced) return patch(String(raced.id));
      throw err;
    }
  }

  async function getPerson(personId: string): Promise<TwentyPerson | null> {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(personId)) return null;
    try {
      const body = await request<{ data?: { person?: Row } }>(`/people/${encodeURIComponent(personId)}?depth=1`);
      return body.data?.person ? toPerson(body.data.person) : null;
    } catch (err) {
      if (err instanceof Error && /HTTP 404/.test(err.message)) return null;
      throw err;
    }
  }

  return {
    getPerson,
    async findPersonByPhone(number) {
      const national = nationalNumber(number);
      if (!/^\d{4,15}$/.test(national)) return null;
      const rows = await list(
        'people',
        `or(phones.primaryPhoneNumber[eq]:"${national}",phones.primaryPhoneNumber[eq]:"${number}",phones.additionalPhones[like]:"%${national}%")`,
        1,
        1,
      );
      return rows[0] ? toPerson(rows[0]) : null;
    },
    upsertPhoneCall: (call, line, extras) => upsert('phoneCalls', 'externalCallId', phoneCallRecord(call, line, extras.recordingUrl)),
    upsertSmsMessage: (message, line) => upsert('smsMessages', 'externalMessageId', smsMessageRecord(message, line)),
    async touchConversation(input) {
      const record: Row = {
        name: input.personId ? undefined : input.prospectNumber,
        prospectNumber: input.prospectNumber,
        repNumber: input.line.number,
        lastActivityAt: input.at,
        lastChannel: input.channel,
        lastPreview: input.preview.slice(0, 200),
        unread: input.unread,
        externalConversationKey: `${input.line.number}:${input.prospectNumber}`,
        repId: input.line.memberId,
      };
      if (input.personId) {
        record.personId = input.personId;
        const person = await getPerson(input.personId).catch(() => null);
        record.name = person?.name || input.prospectNumber;
      }
      return upsert('conversations', 'externalConversationKey', record);
    },
  };
}
