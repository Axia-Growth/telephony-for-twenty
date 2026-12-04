import { describe, expect, it } from 'vitest';

import { callEvent, corr } from '../test-support/events.js';
import { makeCallDeps } from '../test-support/fakes.js';
import { LEAD_NUMBER, REP_CELL, REP_NUMBER } from '../test-support/fixtures.js';
import { checkOutboundCall, clickToCall, handleCallEvent, sweepUnsyncedCalls } from './service.js';

const member = { workspaceMemberId: 'member-1' };

describe('clickToCall', () => {
  it('rings the rep cell from the line number with machine detection', async () => {
    const deps = makeCallDeps();
    const r = await clickToCall(member, { to: '(212) 555-0123' }, deps);
    expect(r.ok).toBe(true);
    const dial = deps.provider.log.find((l) => l.op === 'dial')!.args[0] as Record<string, unknown>;
    expect(dial).toMatchObject({ to: REP_CELL, from: REP_NUMBER, answeringMachineDetection: true });
    expect(dial.correlation).toMatchObject({ leg: 'rep' });
    if (r.ok) expect(r.call.repLegId).toBe('leg-1');
  });

  it('fails closed on do-not-contact, opt-out, check failure and calling hours; nothing is dialled', async () => {
    for (const [dnc, error] of [
      [{ allowed: false, reason: 'listed' }, 'blocked_do_not_contact'],
      [{ allowed: false, reason: 'opted_out' }, 'blocked_opted_out'],
      [{ allowed: false, reason: 'check_failed' }, 'blocked_check_failed'],
    ] as const) {
      const deps = makeCallDeps();
      deps.dncDecision = dnc;
      expect(await clickToCall(member, { to: LEAD_NUMBER }, deps)).toMatchObject({ ok: false, status: 403, error });
      expect(deps.provider.log).toHaveLength(0);
    }
    const deps = makeCallDeps();
    deps.dnc = { name: 'boom', check: async () => { throw new Error('down'); } };
    expect(await clickToCall(member, { to: LEAD_NUMBER }, deps)).toMatchObject({ error: 'blocked_check_failed' });

    const late = makeCallDeps();
    late.hours = { allowed: false, reason: 'outside_hours', timeZone: 'America/New_York', localTime: '21:30', nextAllowedAt: '2026-03-03T14:00:00.000Z' };
    expect(await clickToCall(member, { to: LEAD_NUMBER }, late)).toMatchObject({
      ok: false,
      error: 'blocked_calling_hours',
      nextAllowedAt: '2026-03-03T14:00:00.000Z',
    });
    expect(late.provider.log).toHaveLength(0);
  });

  it('rejects members with no line, bad numbers and self-calls', async () => {
    const deps = makeCallDeps();
    expect(await clickToCall({ workspaceMemberId: 'nobody' }, { to: LEAD_NUMBER }, deps)).toMatchObject({ error: 'no_line' });
    expect(await clickToCall(member, { to: '12' }, deps)).toMatchObject({ error: 'invalid_number' });
    expect(await clickToCall(member, { to: REP_NUMBER }, deps)).toMatchObject({ error: 'self_contact' });
  });
});

describe('checkOutboundCall', () => {
  it('returns the normalized number when allowed', async () => {
    expect(await checkOutboundCall(member, { to: '212-555-0123' }, makeCallDeps())).toEqual({ ok: true, number: LEAD_NUMBER });
  });
});

describe('handleCallEvent', () => {
  it('rings the rep browser for an inbound call, with caller headers', async () => {
    const deps = makeCallDeps();
    const r = await handleCallEvent(callEvent('call.initiated', { legId: 'caller', direction: 'inbound', from: LEAD_NUMBER, to: REP_NUMBER }), deps);
    expect(r.status).toBe('processed');
    const dial = deps.provider.log.find((l) => l.op === 'dial')!.args[0] as Record<string, unknown>;
    expect(dial).toMatchObject({ to: 'sip:rep1@sip.example.com', from: REP_NUMBER, timeoutSecs: 15 });
    expect((dial.customHeaders as Record<string, string>)['X-Caller-Number']).toBe(LEAD_NUMBER);
    const call = [...deps.store.data.calls.values()][0];
    expect(call).toMatchObject({ direction: 'inbound', state: 'browser_ringing', prospectLegId: 'caller', browserLegId: 'leg-1' });
  });

  it('falls back to answering the caller when the browser cannot be dialled', async () => {
    const deps = makeCallDeps();
    deps.provider.failNext.add('dial');
    await handleCallEvent(callEvent('call.initiated', { legId: 'caller', direction: 'inbound', from: LEAD_NUMBER, to: REP_NUMBER }), deps);
    const call = [...deps.store.data.calls.values()][0];
    expect(call.state).toBe('announcing');
    expect(deps.provider.log.map((l) => l.op)).toEqual(['dial', 'answer']);
  });

  it('ignores inbound calls to unknown lines', async () => {
    const deps = makeCallDeps();
    const r = await handleCallEvent(callEvent('call.initiated', { legId: 'c', direction: 'inbound', from: LEAD_NUMBER, to: '+15555550199' }), deps);
    expect(r.status).toBe('ignored');
  });

  it('hangs up a browser call that skipped the pre-check and is outside calling hours', async () => {
    const deps = makeCallDeps();
    deps.hours = { allowed: false, reason: 'outside_hours', timeZone: 'America/New_York', localTime: '07:00', nextAllowedAt: null };
    const r = await handleCallEvent(callEvent('call.initiated', { legId: 'webrtc-1', direction: 'outbound', from: REP_NUMBER, to: LEAD_NUMBER }), deps);
    expect(r.status).toBe('processed');
    expect(deps.provider.log.map((l) => l.op)).toEqual(['hangup']);
    const call = [...deps.store.data.calls.values()][0];
    expect(call).toMatchObject({ state: 'ended', outcome: 'blocked_calling_hours', channel: 'browser' });
    expect(deps.twenty.phoneCalls.size).toBe(1);
  });

  it('stores the recording, transcribes it and syncs Twenty with a signed URL', async () => {
    const deps = makeCallDeps({ transcriber: { name: 't', transcribe: async () => ({ text: 'Rep: hi' }) } });
    const r = await clickToCall(member, { to: LEAD_NUMBER }, deps);
    if (!r.ok) throw new Error('setup');
    await deps.store.calls.update(r.call.id, { state: 'bridged', bridgedAt: '2026-03-02T15:01:00.000Z', prospectLegId: 'leg-p' });
    await handleCallEvent(callEvent('call.hangup', { legId: 'leg-p', occurredAt: '2026-03-02T15:02:00.000Z' }), deps);
    expect((await deps.store.calls.get(r.call.id))?.twentySyncedAt).toBeNull();
    await handleCallEvent(callEvent('call.recording_saved', { legId: 'leg-1', correlation: corr(r.call.id, 'rep'), recordingUrl: 'https://rec.example.com/x.mp3' }), deps);
    const done = await deps.store.calls.get(r.call.id);
    expect(done).toMatchObject({ recordingKey: `calls/${r.call.id}.mp3`, transcript: 'Rep: hi', transcriptStatus: 'done', outcome: 'completed' });
    expect(done?.twentySyncedAt).not.toBeNull();
    await expect(deps.recordings.get(`calls/${r.call.id}.mp3`)).resolves.not.toBeNull();
    const synced = deps.twenty.phoneCalls.get(r.call.id) as { extras: { recordingUrl: string } };
    expect(synced.extras.recordingUrl).toContain(`/api/recordings/${r.call.id}`);
  });

  it('retries failed Twenty syncs in the sweep', async () => {
    const deps = makeCallDeps();
    deps.twenty.failSync = true;
    const r = await clickToCall(member, { to: LEAD_NUMBER }, deps);
    if (!r.ok) throw new Error('setup');
    await handleCallEvent(callEvent('call.hangup', { legId: 'leg-1', hangupCause: 'timeout' }), deps);
    expect((await deps.store.calls.get(r.call.id))?.twentySyncedAt).toBeNull();
    deps.twenty.failSync = false;
    expect(await sweepUnsyncedCalls(deps)).toBe(1);
    expect((await deps.store.calls.get(r.call.id))?.outcome).toBe('rep_no_answer');
  });
});
