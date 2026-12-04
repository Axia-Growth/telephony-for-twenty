/**
 * Call state machine: PURE.
 *
 * `transition(call, event, ctx)` takes the stored call and one normalized
 * provider event and returns what should happen: a row patch, the commands to
 * send, and side-effect flags (save a recording, sync to Twenty). No I/O
 * here; src/calls/service.ts owns persistence and execution, so every path is
 * unit-testable.
 *
 * Outbound, cell bridge:
 *   rep_dialing → rep_answered → [rep_confirming] → prospect_dialing →
 *   announcing → bridged → ended
 *   Invariant: the lead is dialled ONLY after the rep's cell leg was answered
 *   by a human (machine detection `human`, or `not_sure` + the rep pressing 1).
 *   A rep no-answer / voicemail / decline ends the call; the lead is never dialled.
 *
 * Outbound, browser: browser_dialing → browser_live → ended (one WebRTC leg).
 *
 * Inbound:
 *   browser_ringing (rep's browser rings, caller parked)
 *     → answered in browser: answer caller + bridge → bridged → ended
 *     → not answered: rep cell (if any) → else voicemail
 *   announcing (caller answered) → rep_dialing (rep cell rings) → bridged → ended
 *   nobody answers → voicemail (greeting → record) → ended
 */

import type { Call, CallOutcome, CallState, E164, Leg } from '../domain/types.js';
import type { ProviderCallEvent } from '../providers/types.js';
import type { CallPatch } from '../store/types.js';
import type { Command } from './commands.js';

export const RECORDING_ANNOUNCEMENT = 'This call may be recorded for quality and training purposes.';
export const REP_CONNECTING_PROMPT = 'Connecting your call now.';
export const REP_CONFIRM_PROMPT = 'Press 1 to connect your call.';
export const DEFAULT_VOICEMAIL_GREETING =
  'Sorry we missed your call. Please leave a message after the tone and we will call you back.';
export const VOICEMAIL_MAX_LENGTH_SECS = 120;

export interface TransitionContext {
  /** The rep's cell for this call's line, or null (browser-only line). */
  repCell: E164 | null;
  prospectRingSecs: number;
  cellRingSecs: number;
  /** Record bridged calls (dual channel). */
  recordCalls: boolean;
  /** Speak RECORDING_ANNOUNCEMENT to the lead/caller before connecting. */
  recordingAnnouncement: boolean;
  /** The rep's recorded greeting (short-lived signed URL), if they have one. */
  greetingAudioUrl?: string | null;
  /** Override for the spoken default greeting. */
  voicemailGreetingText?: string | null;
}

export interface Transition {
  patch: CallPatch;
  commands: Command[];
  /** Download and store the recording at this provider URL. */
  saveRecording?: { url: string };
  /** The call reached a state worth writing to Twenty now. */
  syncToTwenty: boolean;
  /** Human-readable reason (logs, debugging). */
  note: string;
}

const NOOP = (note: string): Transition => ({ patch: {}, commands: [], syncToTwenty: false, note });

/** Status of a speak/playback-ended event, when the adapter reports one (absent = completed). */
const eventStatus = (event: ProviderCallEvent): string | null => {
  const s = (event as ProviderCallEvent & { status?: unknown }).status;
  return typeof s === 'string' ? s : null;
};

/** Which leg of `call` an event belongs to: the echoed correlation first, then stored leg ids. */
export function legOf(call: Pick<Call, 'id' | 'repLegId' | 'prospectLegId' | 'browserLegId'>, event: ProviderCallEvent): Leg | null {
  if (event.correlation && event.correlation.callId === call.id) return event.correlation.leg;
  if (event.legId === call.repLegId) return 'rep';
  if (event.legId === call.prospectLegId) return 'prospect';
  if (event.legId === call.browserLegId) return 'browser';
  return null;
}

function secondsBetween(fromIso: string | null | undefined, toIso: string): number | null {
  if (!fromIso) return null;
  const ms = Date.parse(toIso) - Date.parse(fromIso);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
}

const digitsOf = (n: string | null | undefined) => (n ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

/**
 * The cell an unanswered inbound call may ring through to, or null. A call
 * FROM the rep's own cell (e.g. a test call) is never forwarded back to it.
 */
export function cellFallbackTarget(repCell: E164 | null, prospectNumber: E164): E164 | null {
  if (!repCell) return null;
  return digitsOf(repCell) === digitsOf(prospectNumber) ? null : repCell;
}

/** Hang up the other side of the call when one leg ends. */
function hangupOther(call: Call, endedLeg: Leg): Command[] {
  const other =
    endedLeg === 'browser' || endedLeg === 'rep'
      ? call.prospectLegId
      : call.browserLegId ?? call.repLegId;
  return other ? [{ kind: 'hangup', legId: other }] : [];
}

function end(call: Call, event: ProviderCallEvent, outcome: CallOutcome, commands: Command[], note: string, extra: CallPatch = {}): Transition {
  return {
    patch: {
      state: 'ended',
      outcome,
      endedAt: event.occurredAt,
      endCause: event.hangupCause ?? call.endCause ?? null,
      ...extra,
    },
    commands,
    // A call that never bridged (and is not a voicemail) has no recording coming: sync now.
    // A recorded call is synced when its recording lands, or by the sweep if it never does.
    syncToTwenty: !(call.bridgedAt || call.voicemailStartedAt) || Boolean(call.recordingKey),
    note,
  };
}

function machineVerdict(result: string | null | undefined): 'human' | 'machine' | 'not_sure' {
  const r = String(result ?? '').toLowerCase();
  if (r.startsWith('human')) return 'human';
  if (r === 'machine' || r === 'fax' || r.startsWith('fax')) return 'machine';
  return 'not_sure';
}

function recordingSaved(call: Call, event: ProviderCallEvent): Transition {
  if (!event.recordingUrl) return NOOP('recording saved without a download url');
  return { patch: {}, commands: [], saveRecording: { url: event.recordingUrl }, syncToTwenty: call.state === 'ended', note: 'recording saved' };
}

const PRE_BRIDGE: readonly CallState[] = ['rep_dialing', 'rep_answered', 'rep_confirming', 'prospect_dialing', 'announcing'];

export function transition(call: Call, event: ProviderCallEvent, ctx: TransitionContext): Transition {
  if (call.state === 'ended') {
    if (event.kind === 'call.recording_saved') return recordingSaved(call, event);
    return NOOP('call already ended');
  }
  const leg = legOf(call, event);
  if (!leg) return NOOP('event does not belong to a known leg');
  if (call.direction === 'inbound') return inbound(call, event, leg, ctx);
  if (call.channel === 'browser') return browserOutbound(call, event, leg, ctx);
  return cellBridgeOutbound(call, event, leg, ctx);
}

// ───────────────────────── outbound, browser ─────────────────────────

function browserOutbound(call: Call, event: ProviderCallEvent, leg: Leg, ctx: TransitionContext): Transition {
  if (leg !== 'browser') return NOOP('event on unexpected leg for a browser call');
  switch (event.kind) {
    case 'call.initiated':
      return call.browserLegId ? NOOP('browser leg initiated') : { ...NOOP('browser leg initiated'), patch: { browserLegId: event.legId } };
    case 'call.answered': {
      if (call.state !== 'browser_dialing') return NOOP('browser leg answered (late/duplicate)');
      const legId = call.browserLegId ?? event.legId;
      return {
        patch: { state: 'browser_live', prospectAnsweredAt: event.occurredAt, answeredAt: event.occurredAt, bridgedAt: event.occurredAt, browserLegId: legId },
        commands: ctx.recordCalls ? [{ kind: 'record_start', legId }] : [],
        syncToTwenty: false,
        note: 'browser call answered',
      };
    }
    case 'call.hangup': {
      const cause = event.hangupCause ?? '';
      if (call.state === 'browser_live') {
        const t = end(call, event, 'completed', [], 'browser call ended', { talkSeconds: secondsBetween(call.prospectAnsweredAt, event.occurredAt) });
        return { ...t, syncToTwenty: !ctx.recordCalls };
      }
      const outcome: CallOutcome =
        cause === 'user_busy' ? 'prospect_busy' : cause === 'call_rejected' ? 'prospect_hung_up' : cause === 'timeout' || cause === 'no_answer' || cause === 'originator_cancel' || cause === '' ? 'prospect_no_answer' : 'failed';
      return end(call, event, outcome, [], `browser call ended before answer (${cause || 'unknown'})`);
    }
    case 'call.recording_saved':
      return recordingSaved(call, event);
    default:
      return NOOP(`ignored ${event.kind}`);
  }
}

// ───────────────────────── outbound, cell bridge ─────────────────────────

function dialProspect(call: Call, ctx: TransitionContext): Command[] {
  const commands: Command[] = [];
  if (call.repLegId) commands.push({ kind: 'speak', legId: call.repLegId, text: REP_CONNECTING_PROMPT });
  commands.push({
    kind: 'dial',
    leg: 'prospect',
    to: call.prospectNumber,
    // Caller ID the lead sees is the line's number, never the rep's cell.
    from: call.repNumber,
    timeoutSecs: ctx.prospectRingSecs,
    amd: true,
  });
  return commands;
}

function bridgeRepToProspect(call: Call, prospectLegId: string): Command {
  return { kind: 'bridge', legId: call.repLegId ?? '', otherLegId: prospectLegId };
}

function cellBridgeOutbound(call: Call, event: ProviderCallEvent, leg: Leg, ctx: TransitionContext): Transition {
  switch (event.kind) {
    case 'call.initiated': {
      if (leg === 'rep' && !call.repLegId) return { ...NOOP('rep leg initiated'), patch: { repLegId: event.legId } };
      if (leg === 'prospect' && !call.prospectLegId) return { ...NOOP('prospect leg initiated'), patch: { prospectLegId: event.legId } };
      return NOOP('leg initiated');
    }
    case 'call.answered': {
      if (leg === 'rep') {
        if (call.state !== 'rep_dialing') return NOOP('rep answered (late/duplicate)');
        return { patch: { state: 'rep_answered', answeredAt: event.occurredAt }, commands: [], syncToTwenty: false, note: 'rep answered; awaiting machine detection' };
      }
      if (call.state !== 'prospect_dialing') return NOOP('prospect answered in unexpected state');
      const prospectLegId = call.prospectLegId ?? event.legId;
      const patch: CallPatch = { state: 'announcing', prospectAnsweredAt: event.occurredAt, prospectLegId };
      if (ctx.recordingAnnouncement) {
        return { patch, commands: [{ kind: 'speak', legId: prospectLegId, text: RECORDING_ANNOUNCEMENT }], syncToTwenty: false, note: 'prospect answered; announcing recording' };
      }
      if (!call.repLegId) return { ...NOOP('prospect answered without a rep leg'), patch };
      return { patch, commands: [bridgeRepToProspect(call, prospectLegId)], syncToTwenty: false, note: 'prospect answered; bridging' };
    }
    case 'call.machine_detection': {
      const verdict = machineVerdict(event.machineDetection);
      if (leg === 'prospect') return { ...NOOP(`prospect machine detection ${verdict}`), patch: { prospectMachineDetection: event.machineDetection ?? verdict } };
      if (call.state !== 'rep_answered' && call.state !== 'rep_dialing') return NOOP('rep machine detection after decision');
      const base: CallPatch = { repMachineDetection: event.machineDetection ?? verdict, answeredAt: call.answeredAt ?? event.occurredAt };
      if (verdict === 'machine') {
        const cmds: Command[] = call.repLegId ? [{ kind: 'hangup', legId: call.repLegId }] : [];
        return end(call, event, 'rep_voicemail', cmds, "rep's cell went to voicemail; lead never dialled", base);
      }
      if (verdict === 'not_sure') {
        if (!call.repLegId) return NOOP('rep machine detection not_sure without a leg id');
        return {
          patch: { ...base, state: 'rep_confirming' },
          commands: [{ kind: 'gather', legId: call.repLegId, prompt: REP_CONFIRM_PROMPT, validDigits: '1', maxDigits: 1, timeoutMs: 8000 }],
          syncToTwenty: false,
          note: 'rep machine detection not_sure; asking rep to press 1',
        };
      }
      return { patch: { ...base, state: 'prospect_dialing' }, commands: dialProspect(call, ctx), syncToTwenty: false, note: 'rep is human; dialling lead' };
    }
    case 'call.gather_ended': {
      if (leg !== 'rep' || call.state !== 'rep_confirming') return NOOP('gather outside confirm');
      if ((event.digits ?? '') === '1') {
        return { patch: { state: 'prospect_dialing' }, commands: dialProspect(call, ctx), syncToTwenty: false, note: 'rep confirmed; dialling lead' };
      }
      const cmds: Command[] = call.repLegId ? [{ kind: 'hangup', legId: call.repLegId }] : [];
      return end(call, event, 'rep_voicemail', cmds, 'rep did not confirm; lead never dialled');
    }
    case 'call.speak_ended': {
      if (leg === 'prospect' && call.state === 'announcing' && call.repLegId && call.prospectLegId) {
        return { patch: {}, commands: [bridgeRepToProspect(call, call.prospectLegId)], syncToTwenty: false, note: 'announcement done; bridging' };
      }
      return NOOP('speak ended (no-op)');
    }
    case 'call.bridged': {
      if (call.state === 'bridged') return NOOP('second leg bridged');
      if (call.state !== 'announcing' && call.state !== 'prospect_dialing') return NOOP('bridged in unexpected state');
      return {
        patch: { state: 'bridged', bridgedAt: event.occurredAt },
        commands: ctx.recordCalls && call.repLegId ? [{ kind: 'record_start', legId: call.repLegId }] : [],
        syncToTwenty: false,
        note: 'bridged',
      };
    }
    case 'call.hangup':
      return cellBridgeHangup(call, event, leg, ctx);
    case 'call.recording_saved':
      return recordingSaved(call, event);
    default:
      return NOOP(`ignored ${event.kind}`);
  }
}

function cellBridgeHangup(call: Call, event: ProviderCallEvent, leg: Leg, ctx: TransitionContext): Transition {
  const cause = event.hangupCause ?? '';
  if (call.state === 'bridged') {
    const outcome: CallOutcome = call.prospectMachineDetection && machineVerdict(call.prospectMachineDetection) === 'machine' ? 'prospect_voicemail' : 'completed';
    const t = end(call, event, outcome, hangupOther(call, leg), `${leg} hung up after bridge`, { talkSeconds: secondsBetween(call.bridgedAt, event.occurredAt) });
    return { ...t, syncToTwenty: !ctx.recordCalls };
  }
  if (!PRE_BRIDGE.includes(call.state)) return NOOP('hangup in unexpected state');
  if (leg === 'rep') {
    if (call.state === 'rep_dialing') {
      const outcome: CallOutcome = cause === 'user_busy' ? 'rep_busy' : cause === 'call_rejected' ? 'rep_declined' : 'rep_no_answer';
      return end(call, event, outcome, [], `rep leg ended (${cause || 'unknown'}) before answer; lead never dialled`);
    }
    return end(call, event, 'rep_hung_up', hangupOther(call, 'rep'), 'rep hung up before bridge');
  }
  if (call.state === 'announcing') return end(call, event, 'prospect_hung_up', hangupOther(call, 'prospect'), 'lead hung up during announcement');
  const outcome: CallOutcome = cause === 'user_busy' ? 'prospect_busy' : 'prospect_no_answer';
  return end(call, event, outcome, hangupOther(call, 'prospect'), `lead leg ended (${cause || 'unknown'}) before answer`);
}

// ───────────────────────── inbound ─────────────────────────

function ringRepCell(call: Call, ctx: TransitionContext, event: ProviderCallEvent): Transition {
  const cell = cellFallbackTarget(ctx.repCell, call.prospectNumber);
  if (!cell) return toVoicemail(call, ctx, 'no rep cell to ring; taking a voicemail');
  return {
    patch: { state: 'rep_dialing', channel: 'cell_bridge' },
    commands: [{ kind: 'dial', leg: 'rep', to: cell, from: call.repNumber, timeoutSecs: ctx.cellRingSecs }],
    syncToTwenty: false,
    note: `ringing rep cell (${event.kind})`,
  };
}

function greet(call: Call, ctx: TransitionContext): Command {
  const legId = call.prospectLegId ?? '';
  const audioUrl = ctx.greetingAudioUrl?.trim();
  if (audioUrl) return { kind: 'play', legId, audioUrl };
  return { kind: 'speak', legId, text: ctx.voicemailGreetingText?.trim() || DEFAULT_VOICEMAIL_GREETING };
}

function toVoicemail(call: Call, ctx: TransitionContext, note: string): Transition {
  const caller = call.prospectLegId;
  if (!caller) return NOOP('voicemail without a caller leg');
  const commands: Command[] = call.prospectAnsweredAt ? [greet(call, ctx)] : [{ kind: 'answer', legId: caller, leg: 'prospect' }];
  return { patch: { state: 'voicemail' }, commands, syncToTwenty: false, note };
}

/** The rep's browser did not answer: answer the caller and ring the cell, else voicemail. */
export function browserRingFallback(call: Call, ctx: TransitionContext): Transition {
  if (!call.prospectLegId) return NOOP('no caller leg');
  if (cellFallbackTarget(ctx.repCell, call.prospectNumber)) {
    return {
      patch: { state: 'announcing' },
      commands: [{ kind: 'answer', legId: call.prospectLegId, leg: 'prospect' }],
      syncToTwenty: false,
      note: 'browser did not answer; falling back to cell',
    };
  }
  return toVoicemail(call, ctx, 'browser did not answer; taking a voicemail');
}

function inbound(call: Call, event: ProviderCallEvent, leg: Leg, ctx: TransitionContext): Transition {
  if (call.state === 'voicemail') return voicemail(call, event, leg, ctx);

  if (leg === 'browser' && call.state === 'browser_ringing') {
    switch (event.kind) {
      case 'call.initiated':
        return call.browserLegId ? NOOP('browser leg initiated') : { ...NOOP('browser leg initiated'), patch: { browserLegId: event.legId } };
      case 'call.answered': {
        const browserLegId = call.browserLegId ?? event.legId;
        if (!call.prospectLegId) return NOOP('browser answered without a caller leg');
        return {
          patch: { browserLegId, answeredAt: event.occurredAt, prospectAnsweredAt: event.occurredAt },
          commands: [
            { kind: 'answer', legId: call.prospectLegId, leg: 'prospect' },
            { kind: 'bridge', legId: call.prospectLegId, otherLegId: browserLegId },
          ],
          syncToTwenty: false,
          note: 'rep answered in browser; bridging caller',
        };
      }
      case 'call.hangup': {
        const t = browserRingFallback({ ...call, browserLegId: null }, ctx);
        return { ...t, patch: { browserLegId: null, browserEndCause: event.hangupCause ?? null, ...t.patch } };
      }
      default:
        return NOOP(`browser ringing: ignored ${event.kind}`);
    }
  }

  // A late event from a browser leg that already lost the ring (e.g. a duplicate hangup) must
  // never end a call that has moved on to the cell or voicemail.
  if (leg === 'browser' && call.state !== 'bridged') return NOOP(`late browser leg ${event.kind}`);

  switch (event.kind) {
    case 'call.answered': {
      if (leg === 'rep') {
        if (call.state !== 'rep_dialing' || !call.prospectLegId) return NOOP('rep answered (no-op)');
        return {
          patch: { answeredAt: event.occurredAt, repLegId: call.repLegId ?? event.legId },
          commands: [{ kind: 'bridge', legId: call.prospectLegId, otherLegId: call.repLegId ?? event.legId }],
          syncToTwenty: false,
          note: 'rep cell answered; bridging caller',
        };
      }
      if (leg !== 'prospect' || call.state !== 'announcing' || call.prospectAnsweredAt) return NOOP('inbound answered (no-op)');
      const answered = { ...call, prospectAnsweredAt: event.occurredAt };
      if (ctx.recordingAnnouncement && call.prospectLegId) {
        return {
          patch: { prospectAnsweredAt: event.occurredAt },
          commands: [{ kind: 'speak', legId: call.prospectLegId, text: RECORDING_ANNOUNCEMENT }],
          syncToTwenty: false,
          note: 'caller answered; announcing recording',
        };
      }
      const t = ringRepCell(answered, ctx, event);
      return { ...t, patch: { prospectAnsweredAt: event.occurredAt, ...t.patch } };
    }
    case 'call.speak_ended':
      if (leg !== 'prospect' || call.state !== 'announcing') return NOOP('speak ended (no-op)');
      return ringRepCell(call, ctx, event);
    case 'call.initiated':
      if (leg === 'rep' && !call.repLegId) return { ...NOOP('rep cell leg initiated'), patch: { repLegId: event.legId } };
      return NOOP('leg initiated');
    case 'call.bridged': {
      if (call.state === 'bridged' || !call.prospectLegId) return NOOP('second leg bridged');
      return {
        patch: { state: 'bridged', bridgedAt: event.occurredAt, answeredAt: call.answeredAt ?? event.occurredAt },
        commands: ctx.recordCalls ? [{ kind: 'record_start', legId: call.prospectLegId }] : [],
        syncToTwenty: false,
        note: 'inbound bridged',
      };
    }
    case 'call.hangup': {
      if (call.state === 'bridged') {
        const t = end(call, event, 'completed', hangupOther(call, leg), `${leg} hung up after bridge`, { talkSeconds: secondsBetween(call.bridgedAt, event.occurredAt) });
        return { ...t, syncToTwenty: !ctx.recordCalls };
      }
      if (leg === 'rep') return toVoicemail(call, ctx, `rep cell did not pick up (${event.hangupCause ?? 'unknown'}); taking a voicemail`);
      return end(call, event, 'prospect_hung_up', hangupOther(call, 'prospect'), 'caller hung up before being connected');
    }
    case 'call.recording_saved':
      return recordingSaved(call, event);
    default:
      return NOOP(`ignored ${event.kind}`);
  }
}

function startVoicemailRecording(call: Call, event: ProviderCallEvent, note: string): Transition {
  return {
    patch: { voicemailStartedAt: event.occurredAt },
    commands: [{ kind: 'record_start', legId: call.prospectLegId ?? '', voicemail: { maxLengthSecs: VOICEMAIL_MAX_LENGTH_SECS } }],
    syncToTwenty: false,
    note,
  };
}

function endVoicemail(call: Call, event: ProviderCallEvent, commands: Command[], note: string): Transition {
  if (!call.voicemailStartedAt) return end(call, event, 'prospect_hung_up', commands, `${note} during the greeting`);
  return end(call, event, 'voicemail_left', commands, `${note}; voicemail left`, {
    isVoicemail: true,
    talkSeconds: secondsBetween(call.voicemailStartedAt, event.occurredAt),
  });
}

function voicemail(call: Call, event: ProviderCallEvent, leg: Leg, ctx: TransitionContext): Transition {
  const caller = call.prospectLegId;
  if (leg !== 'prospect' || !caller) {
    // A late rep/browser leg event while the caller is in voicemail: hang that leg up.
    if (event.kind === 'call.answered' && leg !== 'prospect') return { ...NOOP('late rep answer during voicemail'), commands: [{ kind: 'hangup', legId: event.legId }] };
    return NOOP(`voicemail: ignored ${event.kind} on ${leg} leg`);
  }
  switch (event.kind) {
    case 'call.answered':
      if (call.prospectAnsweredAt) return NOOP('voicemail: caller already answered');
      return { patch: { prospectAnsweredAt: event.occurredAt }, commands: [greet(call, ctx)], syncToTwenty: false, note: 'voicemail: playing greeting' };
    case 'call.speak_ended': {
      if (call.voicemailStartedAt) return NOOP('voicemail: already recording');
      const status = eventStatus(event);
      if (status && status !== 'completed') return NOOP(`voicemail: greeting ${status}`);
      return startVoicemailRecording(call, event, 'voicemail: greeting done; recording');
    }
    case 'call.playback_ended': {
      if (call.voicemailStartedAt) return NOOP('voicemail: already recording');
      const status = eventStatus(event);
      if (status && status !== 'completed') {
        if (status === 'call_hangup') return NOOP('voicemail: greeting interrupted by hangup');
        return {
          patch: {},
          commands: [{ kind: 'speak', legId: caller, text: ctx.voicemailGreetingText?.trim() || DEFAULT_VOICEMAIL_GREETING }],
          syncToTwenty: false,
          note: `voicemail: recorded greeting ${status}; speaking the default`,
        };
      }
      return startVoicemailRecording(call, event, 'voicemail: greeting done; recording');
    }
    case 'call.hangup':
      return endVoicemail(call, event, [], 'caller hung up');
    case 'call.recording_saved': {
      const saved = recordingSaved(call, event);
      if (!saved.saveRecording) return saved;
      return { ...endVoicemail(call, event, [{ kind: 'hangup', legId: caller }], 'voicemail reached its max length'), saveRecording: saved.saveRecording };
    }
    default:
      return NOOP(`voicemail: ignored ${event.kind}`);
  }
}

