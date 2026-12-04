import { describe, expect, it } from 'vitest';

import { LEAD_NUMBER, makeCall, makeLine } from '../test-support/fixtures.js';
import { createTwentyAuth } from './auth.js';
import { callSummary, createTwentyClient, phoneCallRecord } from './client.js';

const jwt = (claims: Record<string, unknown>) =>
  `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

const currentUser = (overrides: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({ data: { currentUser: { id: 'u1', email: 'rep@example.com', workspaceMember: { id: 'wm1' }, currentWorkspace: { id: 'ws1' }, ...overrides } } }),
    { status: 200 },
  );

describe('twenty auth', () => {
  const token = jwt({ type: 'APPLICATION_ACCESS', workspaceId: 'ws1', applicationId: 'app1' });

  it('verifies with the configured Twenty server and caches the result', async () => {
    let calls = 0;
    const urls: string[] = [];
    const auth = createTwentyAuth({
      apiUrl: 'https://crm.example.com/',
      fetchImpl: (async (url: string) => {
        calls++;
        urls.push(url);
        return currentUser();
      }) as unknown as typeof fetch,
    });
    const r1 = await auth.authenticate(`Bearer ${token}`);
    const r2 = await auth.authenticate(`Bearer ${token}`);
    expect(r1).toEqual({ ok: true, member: { workspaceId: 'ws1', workspaceMemberId: 'wm1', userId: 'u1', email: 'rep@example.com' } });
    expect(r2.ok).toBe(true);
    expect(calls).toBe(1);
    expect(urls[0]).toBe('https://crm.example.com/metadata');
  });

  it('rejects missing, malformed, wrong-type and wrong-pinned tokens without calling Twenty', async () => {
    const fetchImpl = (async () => {
      throw new Error('should not be called');
    }) as unknown as typeof fetch;
    const auth = createTwentyAuth({ apiUrl: 'https://crm.example.com', expectedWorkspaceId: 'ws1', expectedApplicationId: 'app1', fetchImpl });
    expect(await auth.authenticate(null)).toMatchObject({ status: 401, error: 'missing_token' });
    expect(await auth.authenticate('Bearer nope')).toMatchObject({ status: 401, error: 'invalid_token' });
    expect(await auth.authenticate(`Bearer ${jwt({ type: 'ACCESS' })}`)).toMatchObject({ status: 401 });
    expect(await auth.authenticate(`Bearer ${jwt({ type: 'APPLICATION_ACCESS', workspaceId: 'other', applicationId: 'app1' })}`)).toMatchObject({
      status: 403,
      error: 'wrong_workspace',
    });
    expect(await auth.authenticate(`Bearer ${jwt({ type: 'APPLICATION_ACCESS', workspaceId: 'ws1', applicationId: 'other' })}`)).toMatchObject({
      status: 403,
      error: 'wrong_application',
    });
  });

  it('maps Twenty rejections and outages', async () => {
    const reject = createTwentyAuth({
      apiUrl: 'https://crm.example.com',
      fetchImpl: (async () => new Response(JSON.stringify({ errors: [{ message: 'x' }] }), { status: 401 })) as unknown as typeof fetch,
    });
    expect(await reject.authenticate(`Bearer ${token}`)).toMatchObject({ status: 401 });
    const down = createTwentyAuth({
      apiUrl: 'https://crm.example.com',
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED');
      }) as unknown as typeof fetch,
    });
    expect(await down.authenticate(`Bearer ${token}`)).toMatchObject({ status: 503, error: 'twenty_unreachable' });
  });
});

describe('twenty client', () => {
  it('builds a provider-neutral phoneCall record', () => {
    const call = makeCall({ outcome: 'completed', talkSeconds: 192, state: 'ended', personId: 'p1', provider: 'telnyx' });
    const rec = phoneCallRecord(call, makeLine(), 'https://phone.example.com/api/recordings/call-1?exp=1&sig=x');
    expect(rec).toMatchObject({
      name: 'Outbound call · 3m 12s · Connected',
      provider: 'telnyx',
      direction: 'OUTBOUND',
      channel: 'CELL_BRIDGE',
      outcome: 'COMPLETED',
      externalCallId: 'call-1',
      personId: 'p1',
      repId: 'member-1',
    });
    expect(callSummary(makeCall())).toBe('Outbound call · In progress');
  });

  it('upserts: PATCHes an existing record found by external id, else POSTs', async () => {
    const requests: Array<{ method: string; url: string }> = [];
    let existing = false;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      requests.push({ method: init.method ?? 'GET', url });
      if ((init.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify({ data: { phoneCalls: existing ? [{ id: 'rec-1' }] : [] } }), { status: 200 });
      }
      if (init.method === 'POST') return new Response(JSON.stringify({ data: { createPhoneCall: { id: 'rec-new' } } }), { status: 201 });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const client = createTwentyClient({ apiUrl: 'https://crm.example.com', apiKey: 'k', fetchImpl });
    expect(await client.upsertPhoneCall(makeCall(), makeLine(), { recordingUrl: null })).toBe('rec-new');
    existing = true;
    expect(await client.upsertPhoneCall(makeCall(), makeLine(), { recordingUrl: null })).toBe('rec-1');
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST', 'GET', 'PATCH']);
    expect(requests[0].url).toContain('/rest/phoneCalls?');
    expect(decodeURIComponent(requests[0].url)).toContain('externalCallId[eq]:"call-1"');
  });

  it('finds a person by phone and normalizes their numbers', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          data: {
            people: [
              {
                id: 'p1',
                name: { firstName: 'Pat', lastName: 'Lee' },
                phones: { primaryPhoneNumber: '2125550123', primaryPhoneCallingCode: '+1', additionalPhones: [] },
                company: { name: 'Example Co' },
              },
            ],
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const client = createTwentyClient({ apiUrl: 'https://crm.example.com', apiKey: 'k', fetchImpl });
    expect(await client.findPersonByPhone(LEAD_NUMBER)).toEqual({
      id: 'p1',
      name: 'Pat Lee',
      phones: [LEAD_NUMBER],
      timeZone: null,
      city: null,
      companyName: 'Example Co',
    });
  });
});
