import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAppAuth, REFRESH_SKEW_MS, tokenExpiresAt } from 'src/shared/app-auth';
import { describeCompanionError, FRIENDLY_ERRORS, precheckNotice } from 'src/shared/companion-errors';
import { callSummary, formatDuration, mergeThread, nextPollDelayMs, normalizeOutgoingText, recordingLink } from 'src/shared/thread';
import { personPhone } from 'src/shared/twenty-data';

const jwt = (exp: number) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`;

test('tokenExpiresAt decodes exp and rejects garbage', () => {
  assert.equal(tokenExpiresAt(jwt(1_000)), 1_000_000);
  assert.equal(tokenExpiresAt('not-a-jwt'), null);
  assert.equal(tokenExpiresAt(null), null);
});

test('authFetch refreshes a near-expiry token before sending and retries once on 401', async () => {
  const now = 10_000_000;
  const env: Record<string, string | undefined> = { TWENTY_APP_ACCESS_TOKEN: jwt((now + REFRESH_SKEW_MS / 2) / 1000) };
  const sent: string[] = [];
  let refreshes = 0;
  const auth = createAppAuth({
    env: () => env,
    refreshFromHost: async () => `fresh-${++refreshes}`,
    fetch: async (_url, init) => {
      const token = new Headers(init?.headers).get('Authorization') ?? '';
      sent.push(token);
      return new Response('{}', { status: token === 'Bearer fresh-1' ? 401 : 200 });
    },
    now: () => now,
  });
  const res = await auth.authFetch('https://companion.example.com/api/x');
  assert.equal(res.status, 200);
  assert.deepEqual(sent, ['Bearer fresh-1', 'Bearer fresh-2']);
});

test('every documented companion error code has friendly text', () => {
  const documented = [
    'missing_token', 'invalid_token', 'wrong_workspace', 'wrong_application', 'twenty_unreachable', 'no_line', 'no_phone',
    'invalid_number', 'blocked_do_not_contact', 'blocked_opted_out', 'blocked_check_failed', 'blocked_calling_hours',
    'unknown_time_zone', 'self_contact', 'provider_error', 'not_found', 'forbidden', 'invalid_body',
  ];
  for (const code of documented) assert.ok(FRIENDLY_ERRORS[code], code);
  assert.match(describeCompanionError(403, { error: 'blocked_calling_hours', nextAllowedAt: '2030-01-01T14:00:00Z' }, 'x'), /calling hours.*Next allowed/);
  assert.equal(describeCompanionError(500, { error: 'mystery' }, 'Fallback'), 'Fallback');
  assert.match(describeCompanionError(0, null, 'x'), /reach the companion/);
});

test('precheckNotice: allowed is null; do-not-contact wins over calling hours', () => {
  assert.equal(precheckNotice({ doNotContact: { allowed: true }, callingHours: { allowed: true } }), null);
  assert.match(
    precheckNotice({ doNotContact: { allowed: false, reason: 'opted_out' }, callingHours: { allowed: false } })!,
    /opted out/,
  );
  assert.match(precheckNotice({ doNotContact: { allowed: false, reason: 'check_failed' }, callingHours: { allowed: true } })!, /blocked for safety/);
  assert.match(precheckNotice({ doNotContact: { allowed: true }, callingHours: { allowed: false, reason: 'unknown_time_zone' } })!, /local time/);
});

test('mergeThread sorts calls and texts newest first, undated last', () => {
  const thread = mergeThread(
    [{ id: 'c1', startedAt: '2030-01-01T10:00:00Z' }, { id: 'c2' }],
    [{ id: 's1', sentAt: '2030-01-01T11:00:00Z' }, { id: 's2', createdAt: '2030-01-01T09:00:00Z' }],
  );
  assert.deepEqual(thread.map((e) => e.id), ['s1', 'c1', 's2', 'c2']);
});

test('call formatting helpers', () => {
  assert.equal(formatDuration(192), '3m 12s');
  assert.equal(formatDuration(42), '42s');
  assert.equal(formatDuration(0), '');
  assert.equal(callSummary({ id: 'a', direction: 'OUTBOUND', talkSeconds: 192, outcome: 'COMPLETED' }), 'Outbound call · 3m 12s · Connected');
  assert.equal(callSummary({ id: 'b', isVoicemail: true, talkSeconds: 42 }), 'Voicemail · 42s');
  assert.equal(recordingLink({ id: 'c', recordingUrl: { primaryLinkUrl: 'https://companion.example.com/api/recordings/1?sig=x' } }), 'https://companion.example.com/api/recordings/1?sig=x');
  assert.equal(recordingLink({ id: 'd', recordingUrl: { primaryLinkUrl: 'javascript:alert(1)' } }), null);
});

test('composer and polling helpers', () => {
  assert.equal(normalizeOutgoingText('  hi\r\nthere  '), 'hi\nthere');
  assert.equal(normalizeOutgoingText('   '), null);
  assert.equal(nextPollDelayMs([{ kind: 'call', id: 'x', at: '', record: { id: 'x', outcome: 'IN_PROGRESS' } }]), 5_000);
  assert.equal(nextPollDelayMs([]), 20_000);
});

test('personPhone builds E.164 from Twenty phone parts', () => {
  assert.equal(personPhone({ primaryPhoneNumber: '(555) 555-0123', primaryPhoneCallingCode: '+1' }), '+15555550123');
  assert.equal(personPhone({ primaryPhoneNumber: '+15555550199' }), '+15555550199');
  assert.equal(personPhone({ primaryPhoneNumber: '' }), null);
  assert.equal(personPhone(null), null);
});
