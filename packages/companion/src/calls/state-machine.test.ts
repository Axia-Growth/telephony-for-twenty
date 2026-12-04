import { describe, expect, it } from 'vitest';

import { callEvent, corr } from '../test-support/events.js';
import { LEAD_NUMBER, makeCall, REP_CELL } from '../test-support/fixtures.js';
import { cellFallbackTarget, DEFAULT_VOICEMAIL_GREETING, RECORDING_ANNOUNCEMENT, REP_CONFIRM_PROMPT, transition, type TransitionContext } from './state-machine.js';

const ctx: TransitionContext = {
  repCell: REP_CELL,
  prospectRingSecs: 30,
  cellRingSecs: 25,
  recordCalls: true,
  recordingAnnouncement: false,
};

describe('outbound cell bridge', () => {
  const base = makeCall({ state: 'rep_answered', repLegId: 'leg-rep' });

  it('dials the lead from the line number only after the rep is human', () => {
    const t = transition(base, callEvent('call.machine_detection', { legId: 'leg-rep', machineDetection: 'human' }), ctx);
    expect(t.patch.state).toBe('prospect_dialing');
    expect(t.commands).toEqual([
      { kind: 'speak', legId: 'leg-rep', text: 'Connecting your call now.' },
      { kind: 'dial', leg: 'prospect', to: LEAD_NUMBER, from: base.repNumber, timeoutSecs: 30, amd: true },
    ]);
  });

  it("never dials the lead when the rep's cell hits voicemail", () => {
    const t = transition(base, callEvent('call.machine_detection', { legId: 'leg-rep', machineDetection: 'machine' }), ctx);
    expect(t.patch).toMatchObject({ state: 'ended', outcome: 'rep_voicemail' });
    expect(t.commands).toEqual([{ kind: 'hangup', legId: 'leg-rep' }]);
    expect(t.commands.some((c) => c.kind === 'dial')).toBe(false);
    expect(t.syncToTwenty).toBe(true);
  });

  it('asks the rep to press 1 when unsure, and only dials on "1"', () => {
    const t = transition(base, callEvent('call.machine_detection', { legId: 'leg-rep', machineDetection: 'not_sure' }), ctx);
    expect(t.patch.state).toBe('rep_confirming');
    expect(t.commands[0]).toMatchObject({ kind: 'gather', prompt: REP_CONFIRM_PROMPT, validDigits: '1' });
    const confirming = makeCall({ state: 'rep_confirming', repLegId: 'leg-rep' });
    expect(transition(confirming, callEvent('call.gather_ended', { legId: 'leg-rep', digits: '1' }), ctx).patch.state).toBe('prospect_dialing');
    const no = transition(confirming, callEvent('call.gather_ended', { legId: 'leg-rep', digits: '' }), ctx);
    expect(no.patch.outcome).toBe('rep_voicemail');
    expect(no.commands.some((c) => c.kind === 'dial')).toBe(false);
  });

  it('maps rep no-answer / busy / decline before answer', () => {
    const dialing = makeCall({ state: 'rep_dialing', repLegId: 'leg-rep' });
    const cause = (c: string) => transition(dialing, callEvent('call.hangup', { legId: 'leg-rep', hangupCause: c }), ctx).patch.outcome;
    expect(cause('timeout')).toBe('rep_no_answer');
    expect(cause('user_busy')).toBe('rep_busy');
    expect(cause('call_rejected')).toBe('rep_declined');
  });

  it('bridges when the lead answers, optionally announcing the recording first', () => {
    const dialing = makeCall({ state: 'prospect_dialing', repLegId: 'leg-rep' });
    const ans = callEvent('call.answered', { legId: 'leg-p', correlation: corr('call-1', 'prospect') });
    const t = transition(dialing, ans, ctx);
    expect(t.patch.state).toBe('announcing');
    expect(t.commands).toEqual([{ kind: 'bridge', legId: 'leg-rep', otherLegId: 'leg-p' }]);
    const announced = transition(dialing, ans, { ...ctx, recordingAnnouncement: true });
    expect(announced.commands).toEqual([{ kind: 'speak', legId: 'leg-p', text: RECORDING_ANNOUNCEMENT }]);
  });

  it('records once bridged and computes talk time at hangup', () => {
    const announcing = makeCall({ state: 'announcing', repLegId: 'leg-rep', prospectLegId: 'leg-p' });
    const b = transition(announcing, callEvent('call.bridged', { legId: 'leg-rep', occurredAt: '2026-03-02T15:01:00.000Z' }), ctx);
    expect(b.patch.state).toBe('bridged');
    expect(b.commands).toEqual([{ kind: 'record_start', legId: 'leg-rep' }]);
    expect(transition(announcing, callEvent('call.bridged', { legId: 'leg-rep' }), { ...ctx, recordCalls: false }).commands).toEqual([]);

    const bridged = makeCall({ state: 'bridged', repLegId: 'leg-rep', prospectLegId: 'leg-p', bridgedAt: '2026-03-02T15:01:00.000Z' });
    const h = transition(bridged, callEvent('call.hangup', { legId: 'leg-p', occurredAt: '2026-03-02T15:04:12.000Z' }), ctx);
    expect(h.patch).toMatchObject({ state: 'ended', outcome: 'completed', talkSeconds: 192 });
    expect(h.commands).toEqual([{ kind: 'hangup', legId: 'leg-rep' }]);
    expect(h.syncToTwenty).toBe(false); // waits for the recording
  });

  it('ignores events for unknown legs and for ended calls (except recordings)', () => {
    expect(transition(base, callEvent('call.hangup', { legId: 'nope' }), ctx).note).toMatch(/known leg/);
    const ended = makeCall({ state: 'ended', recordingKey: null });
    expect(transition(ended, callEvent('call.hangup', { legId: 'leg-rep' }), ctx).commands).toEqual([]);
    const rec = transition(ended, callEvent('call.recording_saved', { legId: 'leg-rep', recordingUrl: 'https://rec.example.com/a.mp3' }), ctx);
    expect(rec.saveRecording).toEqual({ url: 'https://rec.example.com/a.mp3' });
    expect(rec.syncToTwenty).toBe(true);
  });
});

describe('outbound browser', () => {
  const dialing = makeCall({ channel: 'browser', state: 'browser_dialing', browserLegId: 'leg-b' });

  it('goes live and records on answer, completes on hangup', () => {
    const a = transition(dialing, callEvent('call.answered', { legId: 'leg-b', occurredAt: '2026-03-02T15:00:00.000Z' }), ctx);
    expect(a.patch.state).toBe('browser_live');
    expect(a.commands).toEqual([{ kind: 'record_start', legId: 'leg-b' }]);
    const live = makeCall({ ...dialing, state: 'browser_live', prospectAnsweredAt: '2026-03-02T15:00:00.000Z' });
    const h = transition(live, callEvent('call.hangup', { legId: 'leg-b', occurredAt: '2026-03-02T15:00:45.000Z' }), ctx);
    expect(h.patch).toMatchObject({ outcome: 'completed', talkSeconds: 45 });
  });

  it('maps unanswered hangups', () => {
    const t = transition(dialing, callEvent('call.hangup', { legId: 'leg-b', hangupCause: 'user_busy' }), ctx);
    expect(t.patch.outcome).toBe('prospect_busy');
  });
});

describe('inbound', () => {
  const ringing = makeCall({ direction: 'inbound', channel: 'browser', state: 'browser_ringing', prospectLegId: 'leg-caller', browserLegId: 'leg-b' });

  it('answers the caller and bridges when the rep answers in the browser', () => {
    const t = transition(ringing, callEvent('call.answered', { legId: 'leg-b', correlation: corr('call-1', 'browser') }), ctx);
    expect(t.commands).toEqual([
      { kind: 'answer', legId: 'leg-caller', leg: 'prospect' },
      { kind: 'bridge', legId: 'leg-caller', otherLegId: 'leg-b' },
    ]);
  });

  it('falls back to the cell when the browser does not answer', () => {
    const t = transition(ringing, callEvent('call.hangup', { legId: 'leg-b', hangupCause: 'timeout' }), ctx);
    expect(t.patch).toMatchObject({ state: 'announcing', browserLegId: null });
    expect(t.commands).toEqual([{ kind: 'answer', legId: 'leg-caller', leg: 'prospect' }]);
    const announcing = makeCall({ ...ringing, state: 'announcing', browserLegId: null });
    const ring = transition(announcing, callEvent('call.answered', { legId: 'leg-caller', correlation: corr('call-1', 'prospect') }), ctx);
    expect(ring.patch.state).toBe('rep_dialing');
    expect(ring.commands).toEqual([{ kind: 'dial', leg: 'rep', to: REP_CELL, from: ringing.repNumber, timeoutSecs: 25 }]);
  });

  it('goes to voicemail when there is no cell, playing the recorded greeting', () => {
    const noCell = { ...ctx, repCell: null, greetingAudioUrl: 'https://phone.example.com/api/greeting/audio?exp=1&sig=x' };
    const t = transition(ringing, callEvent('call.hangup', { legId: 'leg-b' }), noCell);
    expect(t.patch.state).toBe('voicemail');
    expect(t.commands).toEqual([{ kind: 'answer', legId: 'leg-caller', leg: 'prospect' }]);
    const vm = makeCall({ ...ringing, state: 'voicemail', browserLegId: null });
    const greet = transition(vm, callEvent('call.answered', { legId: 'leg-caller' }), noCell);
    expect(greet.commands).toEqual([{ kind: 'play', legId: 'leg-caller', audioUrl: noCell.greetingAudioUrl }]);
  });

  it('never rings the cell for a call from that same cell', () => {
    expect(cellFallbackTarget(REP_CELL, REP_CELL)).toBeNull();
    expect(cellFallbackTarget(REP_CELL, LEAD_NUMBER)).toBe(REP_CELL);
  });

  it('records a voicemail after the greeting and ends with voicemail_left', () => {
    const vm = makeCall({ direction: 'inbound', state: 'voicemail', prospectLegId: 'leg-caller', prospectAnsweredAt: '2026-03-02T15:00:00.000Z' });
    const spoken = transition(vm, callEvent('call.speak_ended', { legId: 'leg-caller', occurredAt: '2026-03-02T15:00:05.000Z' }), ctx);
    expect(spoken.commands).toEqual([{ kind: 'record_start', legId: 'leg-caller', voicemail: { maxLengthSecs: 120 } }]);
    const recording = makeCall({ ...vm, voicemailStartedAt: '2026-03-02T15:00:05.000Z' });
    const hung = transition(recording, callEvent('call.hangup', { legId: 'leg-caller', occurredAt: '2026-03-02T15:00:35.000Z' }), ctx);
    expect(hung.patch).toMatchObject({ outcome: 'voicemail_left', isVoicemail: true, talkSeconds: 30 });
    expect(hung.syncToTwenty).toBe(false);
  });

  it('speaks the default greeting when the recorded greeting fails to play', () => {
    const vm = makeCall({ direction: 'inbound', state: 'voicemail', prospectLegId: 'leg-caller', prospectAnsweredAt: '2026-03-02T15:00:00.000Z' });
    const t = transition(vm, callEvent('call.playback_ended', { legId: 'leg-caller', status: 'failed' }), ctx);
    expect(t.commands).toEqual([{ kind: 'speak', legId: 'leg-caller', text: DEFAULT_VOICEMAIL_GREETING }]);
  });

  it('rep cell no-answer goes to voicemail; a late browser hangup is ignored', () => {
    const dialing = makeCall({ direction: 'inbound', state: 'rep_dialing', prospectLegId: 'leg-caller', repLegId: 'leg-cell', prospectAnsweredAt: '2026-03-02T15:00:00.000Z' });
    const t = transition(dialing, callEvent('call.hangup', { legId: 'leg-cell', hangupCause: 'timeout' }), ctx);
    expect(t.patch.state).toBe('voicemail');
    expect(t.commands[0]).toMatchObject({ kind: 'speak', legId: 'leg-caller' });
    const late = transition(dialing, callEvent('call.hangup', { legId: 'leg-b', correlation: corr('call-1', 'browser') }), ctx);
    expect(late.commands).toEqual([]);
    expect(late.patch).toEqual({});
  });
});
