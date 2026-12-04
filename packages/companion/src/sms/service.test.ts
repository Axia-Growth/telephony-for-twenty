import { describe, expect, it, vi } from 'vitest';

import type { DoNotContactCheck } from '../compliance/types.js';
import { loadConfig } from '../config.js';
import type { OptOut, PhoneLine, SmsMessage } from '../domain/types.js';
import { silentLogger } from '../log.js';
import { ProviderError, type ProviderAdapter, type ProviderSmsEvent } from '../providers/types.js';
import type { NewSmsMessage, SmsPatch, Store } from '../store/types.js';
import type { TwentyClient, TwentyMember } from '../twenty/types.js';
import { handleSmsEvent, sendSms, syncSmsMessage, type SmsDeps } from './service.js';

// Thursday 2026-01-15 12:00 in New York: inside calling hours.
const NOON_NY = new Date('2026-01-15T17:00:00Z');
const NIGHT_NY = new Date('2026-01-16T03:00:00Z'); // 10:00 PM in New York
const LEAD = '+12125550100';
const MEMBER: TwentyMember = { workspaceId: 'ws-1', workspaceMemberId: 'member-1', userId: 'user-1', email: 'rep@example.com' };

const LINE: PhoneLine = {
  id: 'line-1',
  memberId: 'member-1',
  memberEmail: 'rep@example.com',
  displayName: 'Sample Rep',
  number: '+12125550199',
  cellNumber: null,
  provider: 'telnyx',
  providerRefs: {},
  status: 'active',
  createdAt: NOON_NY.toISOString(),
  updatedAt: NOON_NY.toISOString(),
};

function fakeStore(lines: PhoneLine[] = [LINE]) {
  const messages = new Map<string, SmsMessage>();
  const optOuts = new Map<string, OptOut>();
  let seq = 0;
  const store = {
    lines: {
      get: async (id: string) => lines.find((l) => l.id === id) ?? null,
      getByNumber: async (n: string) => lines.find((l) => l.number === n) ?? null,
      getByMember: async (m: string) => lines.find((l) => l.memberId === m) ?? null,
    },
    sms: {
      insert: async (m: NewSmsMessage) => {
        const id = m.id ?? `sms-${++seq}`;
        const row: SmsMessage = { ...m, id, createdAt: NOON_NY.toISOString(), updatedAt: NOON_NY.toISOString() };
        messages.set(id, row);
        return row;
      },
      get: async (id: string) => messages.get(id) ?? null,
      getByProviderMessageId: async (pid: string) => [...messages.values()].find((m) => m.providerMessageId === pid) ?? null,
      update: async (id: string, patch: SmsPatch) => {
        const row = { ...messages.get(id)!, ...patch };
        messages.set(id, row);
        return row;
      },
    },
    optOuts: {
      get: async (n: string) => optOuts.get(n) ?? null,
      add: async (o: Omit<OptOut, 'createdAt'>) => {
        const row = { ...o, createdAt: 'now' };
        optOuts.set(o.number, row);
        return row;
      },
      remove: async (n: string) => void optOuts.delete(n),
    },
  };
  return { store: store as unknown as Store, messages, optOuts };
}

function fakeProvider(send?: ProviderAdapter['sms']['send']) {
  const sent: Array<{ from: string; to: string; text: string }> = [];
  let n = 0;
  const provider = {
    id: 'telnyx',
    displayName: 'Telnyx',
    sms: {
      send:
        send ??
        (async (req: { from: string; to: string; text: string }) => {
          sent.push({ from: req.from, to: req.to, text: req.text });
          return { providerMessageId: `pm-${++n}`, status: 'queued' as const };
        }),
    },
  } as unknown as ProviderAdapter;
  return { provider, sent };
}

function fakeTwenty(overrides: Partial<TwentyClient> = {}) {
  const calls = { upsertSmsMessage: [] as SmsMessage[], touchConversation: [] as Array<Record<string, unknown>> };
  const twenty: TwentyClient = {
    findPersonByPhone: async () => ({ id: 'person-1', name: 'Pat Sample', phones: [LEAD], timeZone: null, city: null, companyName: null }),
    getPerson: async () => ({ id: 'person-1', name: 'Pat Sample', phones: [LEAD], timeZone: null, city: null, companyName: null }),
    upsertPhoneCall: async () => 'pc-1',
    upsertSmsMessage: async (m) => {
      calls.upsertSmsMessage.push(m);
      return `rec-${m.id}`;
    },
    touchConversation: async (input) => {
      calls.touchConversation.push(input);
      return 'conv-1';
    },
    ...overrides,
  };
  return { twenty, calls };
}

const allowAll: DoNotContactCheck = { name: 'allow', check: async () => ({ allowed: true }) };

function makeDeps(opts: { now?: Date; dnc?: DoNotContactCheck; twenty?: Partial<TwentyClient>; send?: ProviderAdapter['sms']['send']; lines?: PhoneLine[] } = {}) {
  const s = fakeStore(opts.lines);
  const p = fakeProvider(opts.send);
  const t = fakeTwenty(opts.twenty);
  const config = loadConfig({ SMS_BRAND_NAME: 'Example Co', SMS_HELP_CONTACT: 'support@example.com', PUBLIC_BASE_URL: 'https://companion.example.com' }, { strict: false });
  const deps: SmsDeps = { store: s.store, provider: p.provider, twenty: t.twenty, dnc: opts.dnc ?? allowAll, config, now: () => opts.now ?? NOON_NY, log: silentLogger };
  return { deps, ...s, ...p, ...t };
}

describe('sendSms gates', () => {
  it('requires an active line', async () => {
    const { deps } = makeDeps({ lines: [{ ...LINE, status: 'suspended' }] });
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, deps)).toMatchObject({ ok: false, error: 'no_line' });
    const { deps: none } = makeDeps({ lines: [] });
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, none)).toMatchObject({ ok: false, error: 'no_line' });
  });

  it('rejects invalid numbers, self texts and bad bodies', async () => {
    const { deps } = makeDeps();
    expect(await sendSms(MEMBER, { to: '12345', text: 'Hi' }, deps)).toMatchObject({ ok: false, status: 400, error: 'invalid_number' });
    expect(await sendSms(MEMBER, { to: '(212) 555-0199', text: 'Hi' }, deps)).toMatchObject({ ok: false, error: 'self_contact' });
    expect(await sendSms(MEMBER, { to: LEAD, text: '   ' }, deps)).toMatchObject({ ok: false, error: 'invalid_body' });
    expect(await sendSms(MEMBER, { to: LEAD, text: 'x'.repeat(1601) }, deps)).toMatchObject({ ok: false, error: 'invalid_body' });
  });

  it('blocks an opted-out lead even if the DNC check would allow', async () => {
    const { deps, optOuts, sent } = makeDeps();
    optOuts.set(LEAD, { number: LEAD, channel: 'sms', source: 'keyword', createdAt: 'x' });
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, deps)).toMatchObject({ ok: false, status: 403, error: 'blocked_opted_out' });
    expect(sent).toHaveLength(0);
  });

  it('maps DNC decisions and fails closed when the check throws', async () => {
    const listed: DoNotContactCheck = { name: 'l', check: async () => ({ allowed: false, reason: 'listed', detail: 'registry' }) };
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, makeDeps({ dnc: listed }).deps)).toMatchObject({ ok: false, error: 'blocked_do_not_contact' });
    const failed: DoNotContactCheck = { name: 'f', check: async () => ({ allowed: false, reason: 'check_failed' }) };
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, makeDeps({ dnc: failed }).deps)).toMatchObject({ ok: false, status: 503, error: 'blocked_check_failed' });
    const throws: DoNotContactCheck = { name: 't', check: async () => { throw new Error('down'); } };
    const r = makeDeps({ dnc: throws });
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, r.deps)).toMatchObject({ ok: false, error: 'blocked_check_failed' });
    expect(r.sent).toHaveLength(0);
  });

  it('blocks outside calling hours with the next allowed time', async () => {
    const { deps, sent } = makeDeps({ now: NIGHT_NY });
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, deps)).toEqual({
      ok: false,
      status: 403,
      error: 'blocked_calling_hours',
      detail: 'Lead local time 22:00 (America/New_York)',
      nextAllowedAt: '2026-01-16T14:00:00.000Z',
    });
    expect(sent).toHaveLength(0);
  });

  it("uses the person's time zone when Twenty has one", async () => {
    // 10:00 PM in New York is 7:00 PM in Los Angeles.
    const { deps } = makeDeps({
      now: NIGHT_NY,
      twenty: { getPerson: async () => ({ id: 'p', name: 'P', phones: [], timeZone: 'America/Los_Angeles', city: null, companyName: null }) },
    });
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi', personId: 'p' }, deps)).toMatchObject({ ok: true });
  });

  it('blocks a number whose time zone is unknown', async () => {
    const { deps } = makeDeps();
    expect(await sendSms(MEMBER, { to: '+15555550100', text: 'Hi' }, deps)).toMatchObject({ ok: false, error: 'unknown_time_zone', nextAllowedAt: null });
  });
});

describe('sendSms delivery', () => {
  it('sends from the line, stores the message and syncs to Twenty', async () => {
    const { deps, sent, calls } = makeDeps();
    const res = await sendSms(MEMBER, { to: '(212) 555-0100', text: ' Hello there ' }, deps);
    expect(sent).toEqual([{ from: LINE.number, to: LEAD, text: 'Hello there' }]);
    expect(res).toMatchObject({
      ok: true,
      message: { direction: 'outbound', status: 'queued', providerMessageId: 'pm-1', personId: 'person-1', twentyRecordId: 'rec-sms-1', provider: 'telnyx' },
    });
    expect(calls.touchConversation[0]).toMatchObject({ channel: 'SMS', unread: false, prospectNumber: LEAD });
  });

  it('still succeeds when Twenty is down and leaves the row for the sweep', async () => {
    const { deps, messages } = makeDeps({ twenty: { upsertSmsMessage: async () => { throw new Error('twenty down'); }, findPersonByPhone: async () => { throw new Error('down'); } } });
    const res = await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, deps);
    expect(res).toMatchObject({ ok: true, message: { twentySyncedAt: null, personId: null } });
    expect([...messages.values()][0].status).toBe('queued');
  });

  it('records a provider failure', async () => {
    const { deps, messages } = makeDeps({ send: async () => { throw new ProviderError('Telnyx send_sms failed with HTTP 422', 'telnyx', 422, '40310'); } });
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, deps)).toMatchObject({ ok: false, status: 502, error: 'provider_error' });
    expect([...messages.values()][0]).toMatchObject({ status: 'failed', errorCode: '40310' });
  });
});

const inbound = (text: string, id = 'pm-in-1'): ProviderSmsEvent => ({
  type: 'sms',
  kind: 'sms.received',
  eventId: `evt-${id}`,
  occurredAt: NOON_NY.toISOString(),
  providerMessageId: id,
  from: LEAD,
  to: LINE.number,
  text,
  errorCode: null,
});

describe('handleSmsEvent: inbound', () => {
  it('stores an inbound text, links the person and marks the conversation unread', async () => {
    const { deps, messages, calls, sent } = makeDeps();
    await handleSmsEvent(inbound('Sounds good'), deps);
    expect([...messages.values()]).toMatchObject([{ direction: 'inbound', status: 'received', body: 'Sounds good', personId: 'person-1', keyword: null }]);
    expect(calls.touchConversation).toEqual([expect.objectContaining({ unread: true, channel: 'SMS' })]);
    expect(sent).toHaveLength(0);
  });

  it('de-duplicates by provider message id', async () => {
    const { deps, messages } = makeDeps();
    await handleSmsEvent(inbound('Hi'), deps);
    await handleSmsEvent(inbound('Hi'), deps);
    expect(messages.size).toBe(1);
  });

  it('ignores texts to unknown numbers', async () => {
    const { deps, messages } = makeDeps();
    await handleSmsEvent({ ...inbound('Hi'), to: '+12125550111' }, deps);
    expect(messages.size).toBe(0);
  });

  it('STOP opts out, sends exactly one confirmation, and blocks later sends', async () => {
    const { deps, optOuts, sent, messages, calls } = makeDeps();
    await handleSmsEvent(inbound(' stop. '), deps);
    expect(optOuts.get(LEAD)).toMatchObject({ channel: 'sms', source: 'keyword' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ from: LINE.number, to: LEAD });
    expect(sent[0].text).toMatch(/unsubscribed from Example Co texts/);
    expect([...messages.values()].find((m) => m.direction === 'inbound')?.keyword).toBe('STOP');
    // The auto-reply does not mark the conversation read.
    expect(calls.touchConversation).toHaveLength(1);
    expect(calls.touchConversation[0]).toMatchObject({ unread: true });

    expect(await sendSms(MEMBER, { to: LEAD, text: 'Are you sure?' }, deps)).toMatchObject({ ok: false, error: 'blocked_opted_out' });
    expect(sent).toHaveLength(1);
  });

  it('STOP is honoured on a suspended line and outside calling hours', async () => {
    const { deps, optOuts, sent } = makeDeps({ lines: [{ ...LINE, status: 'suspended' }], now: NIGHT_NY });
    await handleSmsEvent(inbound('UNSUBSCRIBE'), deps);
    expect(optOuts.has(LEAD)).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it('START removes the opt-out and confirms', async () => {
    const { deps, optOuts, sent } = makeDeps();
    optOuts.set(LEAD, { number: LEAD, channel: 'sms', source: 'keyword', createdAt: 'x' });
    await handleSmsEvent(inbound('Start'), deps);
    expect(optOuts.has(LEAD)).toBe(false);
    expect(sent[0].text).toMatch(/resubscribed/);
    expect(await sendSms(MEMBER, { to: LEAD, text: 'Welcome back' }, deps)).toMatchObject({ ok: true });
  });

  it('HELP replies with brand and contact without changing opt-outs', async () => {
    const { deps, optOuts, sent } = makeDeps();
    await handleSmsEvent(inbound('help'), deps);
    expect(optOuts.size).toBe(0);
    expect(sent[0].text).toBe('Example Co: msg & data rates may apply. Reply STOP to unsubscribe. Help: support@example.com');
  });

  it('a failed opt-out write throws (so the provider retries) and stores nothing', async () => {
    const { deps, messages, store } = makeDeps();
    store.optOuts.add = vi.fn(async () => { throw new Error('db down'); });
    await expect(handleSmsEvent(inbound('STOP'), deps)).rejects.toThrow('db down');
    expect(messages.size).toBe(0);
  });

  it('a failed auto-reply does not throw', async () => {
    const { deps, optOuts } = makeDeps({ send: async () => { throw new Error('carrier down'); } });
    await expect(handleSmsEvent(inbound('STOP'), deps)).resolves.toBeUndefined();
    expect(optOuts.has(LEAD)).toBe(true);
  });
});

describe('handleSmsEvent: delivery receipts', () => {
  const receipt = (kind: ProviderSmsEvent['kind'], errorCode: string | null = null): ProviderSmsEvent => ({
    type: 'sms',
    kind,
    eventId: `evt-${kind}`,
    occurredAt: NOON_NY.toISOString(),
    providerMessageId: 'pm-1',
    from: LINE.number,
    to: LEAD,
    text: '',
    errorCode,
  });

  it('advances status and never regresses a terminal one', async () => {
    const { deps, messages } = makeDeps();
    await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, deps);
    const id = [...messages.keys()][0];
    await handleSmsEvent(receipt('sms.delivered'), deps);
    expect(messages.get(id)?.status).toBe('delivered');
    await handleSmsEvent(receipt('sms.sent'), deps);
    expect(messages.get(id)?.status).toBe('delivered');
  });

  it('records the failure code', async () => {
    const { deps, messages, calls } = makeDeps();
    await sendSms(MEMBER, { to: LEAD, text: 'Hi' }, deps);
    await handleSmsEvent(receipt('sms.failed', '40008'), deps);
    expect([...messages.values()][0]).toMatchObject({ status: 'failed', errorCode: '40008' });
    // Receipts do not bump the conversation again.
    expect(calls.touchConversation).toHaveLength(1);
  });

  it('ignores receipts for unknown messages', async () => {
    const { deps } = makeDeps();
    await expect(handleSmsEvent(receipt('sms.delivered'), deps)).resolves.toBeUndefined();
  });
});

describe('syncSmsMessage', () => {
  it('syncs a previously unsynced message (sweep) and never throws', async () => {
    const { deps, store, calls } = makeDeps({ twenty: { touchConversation: async () => { throw new Error('down'); } } });
    const row = await store.sms.insert({
      lineId: LINE.id, provider: 'telnyx', direction: 'inbound', prospectNumber: LEAD, repNumber: LINE.number, body: 'Hi', status: 'received',
      providerMessageId: 'x', errorCode: null, personId: null, keyword: null, twentyRecordId: null, twentySyncedAt: null,
    });
    const out = await syncSmsMessage(row, deps);
    expect(out.twentySyncedAt).toBeNull();
    expect(calls.upsertSmsMessage).toHaveLength(1);
  });
});
