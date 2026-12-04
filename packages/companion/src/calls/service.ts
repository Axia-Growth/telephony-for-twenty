/**
 * Call service: everything around the pure state machine.
 *
 *  - clickToCall()        cell-bridge call placed for a verified Twenty member
 *  - checkOutboundCall()  pre-dial compliance check for browser calls
 *  - handleCallEvent()    one normalized provider webhook event
 *  - syncCall() / sweep() write finished calls to Twenty
 *
 * Compliance: every outbound call (cell bridge, browser pre-check, AND the
 * server-side check when a browser call actually appears in the webhooks)
 * runs the do-not-contact check, then calling hours. Both fail closed and
 * there is no override.
 */

import type { CallingHoursDecision, DoNotContactCheck } from '../compliance/types.js';
import type { Call, E164, PhoneLine } from '../domain/types.js';
import type { Logger } from '../log.js';
import type { ProviderAdapter, ProviderCallEvent } from '../providers/types.js';
import type { RecordingStore, Transcriber } from '../recordings/types.js';
import type { NewCall, Store } from '../store/types.js';
import type { TwentyClient, TwentyMember } from '../twenty/types.js';
import { executeCommands, type Command } from './commands.js';
import { browserRingFallback, transition, type TransitionContext } from './state-machine.js';

export interface CallServiceConfig {
  prospectRingSecs: number;
  cellRingSecs: number;
  browserRingSecs: number;
  recordCalls: boolean;
  recordingAnnouncement: boolean;
}

export interface CallDeps {
  store: Store;
  provider: ProviderAdapter;
  twenty: TwentyClient;
  dnc: DoNotContactCheck;
  callingHours: (input: { number: E164; timeZone?: string | null; now?: Date }) => CallingHoursDecision;
  toE164: (raw: string | null | undefined) => E164 | null;
  recordings: RecordingStore;
  transcriber: Transcriber | null;
  /** Signed URL of a call recording (what goes into phoneCall.recordingUrl). */
  recordingUrl: (callId: string) => string;
  /** Signed URL of the member's recorded voicemail greeting, or null. */
  greetingUrl: (memberId: string) => Promise<string | null>;
  callConfig: CallServiceConfig;
  log: Logger;
  now?: () => Date;
}

export type ApiFailure = { ok: false; status: number; error: string; detail?: string; nextAllowedAt?: string | null };

const nowOf = (deps: Pick<CallDeps, 'now'>) => deps.now?.() ?? new Date();

/** Is `number` one of the line's own numbers? */
const isOwnNumber = (line: PhoneLine, number: E164) => number === line.number || (line.cellNumber !== null && number === line.cellNumber);

/**
 * Do-not-contact, then calling hours. Resolves the lead's time zone from the
 * Twenty person (optional `timeZone` field) when a personId is given, else
 * from the number. Any failure blocks.
 */
export async function checkCompliance(
  number: E164,
  opts: { personId?: string | null; channel: 'call' | 'sms' },
  deps: Pick<CallDeps, 'dnc' | 'callingHours' | 'twenty' | 'log' | 'now'>,
): Promise<{ ok: true } | ApiFailure> {
  let dnc;
  try {
    dnc = await deps.dnc.check({ number, channel: opts.channel, personId: opts.personId ?? null });
  } catch {
    dnc = { allowed: false as const, reason: 'check_failed' as const };
  }
  if (!dnc.allowed) {
    const error = dnc.reason === 'opted_out' ? 'blocked_opted_out' : dnc.reason === 'check_failed' ? 'blocked_check_failed' : 'blocked_do_not_contact';
    return { ok: false, status: 403, error, detail: dnc.detail };
  }
  let timeZone: string | null = null;
  if (opts.personId) {
    timeZone = (await deps.twenty.getPerson(opts.personId).catch(() => null))?.timeZone ?? null;
  }
  const hours = deps.callingHours({ number, timeZone, now: nowOf(deps) });
  if (!hours.allowed) {
    return {
      ok: false,
      status: 403,
      error: hours.reason === 'unknown_time_zone' ? 'unknown_time_zone' : 'blocked_calling_hours',
      nextAllowedAt: hours.nextAllowedAt,
    };
  }
  return { ok: true };
}

/** Resolve the member's line and normalize the target number. */
async function lineAndTarget(
  member: Pick<TwentyMember, 'workspaceMemberId'>,
  to: string,
  deps: Pick<CallDeps, 'store' | 'toE164'>,
): Promise<{ ok: true; line: PhoneLine; number: E164 } | ApiFailure> {
  const line = await deps.store.lines.getByMember(member.workspaceMemberId);
  if (!line) return { ok: false, status: 409, error: 'no_line' };
  if (!to) return { ok: false, status: 400, error: 'no_phone' };
  const number = deps.toE164(to);
  if (!number) return { ok: false, status: 400, error: 'invalid_number' };
  if (isOwnNumber(line, number)) return { ok: false, status: 400, error: 'self_contact' };
  return { ok: true, line, number };
}

/** Pre-dial check for a browser call (POST /api/calls/check). */
export async function checkOutboundCall(
  member: Pick<TwentyMember, 'workspaceMemberId'>,
  input: { to: string; personId?: string | null },
  deps: CallDeps,
): Promise<{ ok: true; number: E164 } | ApiFailure> {
  const target = await lineAndTarget(member, input.to, deps);
  if (!target.ok) return target;
  const verdict = await checkCompliance(target.number, { personId: input.personId, channel: 'call' }, deps);
  return verdict.ok ? { ok: true, number: target.number } : verdict;
}

function blankCall(line: PhoneLine, provider: string, now: string): Omit<NewCall, 'direction' | 'channel' | 'state' | 'prospectNumber'> {
  return {
    lineId: line.id,
    provider,
    outcome: null,
    repNumber: line.number,
    personId: null,
    repLegId: null,
    prospectLegId: null,
    browserLegId: null,
    startedAt: now,
    answeredAt: null,
    bridgedAt: null,
    endedAt: null,
    talkSeconds: null,
    endCause: null,
    recordingKey: null,
    isVoicemail: false,
    voicemailHeardAt: null,
    transcript: null,
    transcriptStatus: 'none',
    twentyRecordId: null,
    twentySyncedAt: null,
    prospectAnsweredAt: null,
    repMachineDetection: null,
    prospectMachineDetection: null,
    voicemailStartedAt: null,
    browserEndCause: null,
    error: null,
  };
}

/** Cell-bridge call: ring the rep's cell first; the lead is dialled only once the rep is human. */
export async function clickToCall(
  member: Pick<TwentyMember, 'workspaceMemberId'>,
  input: { to: string; personId?: string | null },
  deps: CallDeps,
): Promise<{ ok: true; call: Call } | ApiFailure> {
  const target = await lineAndTarget(member, input.to, deps);
  if (!target.ok) return target;
  const { line, number } = target;
  if (!line.cellNumber) return { ok: false, status: 409, error: 'no_line', detail: 'This line has no cell number for cell-bridge calling' };
  const verdict = await checkCompliance(number, { personId: input.personId, channel: 'call' }, deps);
  if (!verdict.ok) return verdict;

  const now = nowOf(deps).toISOString();
  let call = await deps.store.calls.create({
    ...blankCall(line, deps.provider.id, now),
    direction: 'outbound',
    channel: 'cell_bridge',
    state: 'rep_dialing',
    prospectNumber: number,
    personId: input.personId ?? null,
  });
  const dialRep: Command = { kind: 'dial', leg: 'rep', to: line.cellNumber, from: line.number, timeoutSecs: deps.callConfig.cellRingSecs, amd: true };
  call = await executeCommands(call, [dialRep], { ...deps, line, now: () => nowOf(deps) });
  await syncCallStart(call, line, deps);
  if (call.state === 'ended') return { ok: false, status: 502, error: 'provider_error' };
  return { ok: true, call };
}

function contextFor(call: Call, line: PhoneLine, deps: CallDeps, greetingAudioUrl: string | null): TransitionContext {
  return {
    repCell: line.cellNumber,
    prospectRingSecs: deps.callConfig.prospectRingSecs,
    cellRingSecs: deps.callConfig.cellRingSecs,
    recordCalls: deps.callConfig.recordCalls,
    recordingAnnouncement: deps.callConfig.recordingAnnouncement,
    greetingAudioUrl,
  };
}

/** Find the call an event belongs to: echoed correlation first, then the leg id. */
async function resolveCall(event: ProviderCallEvent, store: Store): Promise<Call | null> {
  if (event.correlation) {
    const byCorrelation = await store.calls.get(event.correlation.callId);
    if (byCorrelation) return byCorrelation;
  }
  return store.calls.getByLegId(event.legId);
}

export type CallEventResult =
  | { status: 'processed'; callId: string; note: string }
  | { status: 'ignored'; note: string };

/** Process one normalized provider call event (already signature-verified and de-duplicated). */
export async function handleCallEvent(event: ProviderCallEvent, deps: CallDeps): Promise<CallEventResult> {
  let call = await resolveCall(event, deps.store);
  if (!call) {
    if (event.kind !== 'call.initiated' && event.kind !== 'call.answered') return { status: 'ignored', note: `no call for ${event.kind}` };
    if (event.direction === 'inbound') return startInbound(event, deps);
    if (event.direction === 'outbound') return startBrowserOutbound(event, deps);
    return { status: 'ignored', note: 'unknown direction' };
  }
  const line = await deps.store.lines.get(call.lineId);
  if (!line) return { status: 'ignored', note: 'call has no line' };

  const greetingAudioUrl =
    call.direction === 'inbound' && call.state !== 'ended' && !call.voicemailStartedAt
      ? await deps.greetingUrl(line.memberId).catch(() => null)
      : null;
  const t = transition(call, event, contextFor(call, line, deps, greetingAudioUrl));

  if (Object.keys(t.patch).length > 0) call = await deps.store.calls.update(call.id, t.patch);
  call = await executeCommands(call, t.commands, { ...deps, line, now: () => nowOf(deps) });

  if (t.saveRecording) call = await saveRecording(call, t.saveRecording.url, deps);
  if (t.syncToTwenty || (t.saveRecording && call.state === 'ended')) call = await syncCall(call, deps);
  return { status: 'processed', callId: call.id, note: t.note };
}

/** A lead called a line: ring the rep's browser first if possible, else answer and ring the cell / voicemail. */
async function startInbound(event: ProviderCallEvent, deps: CallDeps): Promise<CallEventResult> {
  const to = deps.toE164(event.to);
  const line = to ? await deps.store.lines.getByNumber(to) : null;
  if (!line || line.status !== 'active') return { status: 'ignored', note: 'inbound call to an unknown line' };
  const caller = deps.toE164(event.from) ?? event.from ?? 'unknown';
  const person = deps.toE164(event.from) ? await deps.twenty.findPersonByPhone(caller).catch(() => null) : null;
  const browserTarget = deps.provider.webrtc.browserDialTarget(line);
  const now = event.occurredAt || nowOf(deps).toISOString();

  let call = await deps.store.calls.create({
    ...blankCall(line, deps.provider.id, now),
    direction: 'inbound',
    channel: browserTarget ? 'browser' : 'cell_bridge',
    state: browserTarget ? 'browser_ringing' : 'announcing',
    prospectNumber: caller,
    prospectLegId: event.legId,
    personId: person?.id ?? null,
  });
  const exec = (commands: Command[]) => executeCommands(call, commands, { ...deps, line, now: () => nowOf(deps) });
  if (browserTarget) {
    try {
      const { legId } = await deps.provider.calls.dial({
        from: line.number,
        to: browserTarget,
        line,
        correlation: { callId: call.id, leg: 'browser' },
        timeoutSecs: deps.callConfig.browserRingSecs,
        fromDisplayName: (person?.name || caller).slice(0, 40),
        customHeaders: {
          'X-Caller-Number': caller,
          ...(person?.name ? { 'X-Caller-Name': person.name.slice(0, 80) } : {}),
          ...(person?.companyName ? { 'X-Caller-Company': person.companyName.slice(0, 80) } : {}),
        },
        idempotencyKey: `${call.id}:dial-browser`,
      });
      call = await deps.store.calls.update(call.id, { browserLegId: legId });
    } catch (err) {
      // The browser could not even be dialled: fall back exactly as if it had not answered.
      deps.log.warn('browser ring failed; falling back', { callId: call.id, error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' });
      const greetingAudioUrl = await deps.greetingUrl(line.memberId).catch(() => null);
      const t = browserRingFallback(call, contextFor(call, line, deps, greetingAudioUrl));
      if (Object.keys(t.patch).length > 0) call = await deps.store.calls.update(call.id, t.patch);
      call = await exec(t.commands);
    }
  } else {
    call = await exec([{ kind: 'answer', legId: event.legId, leg: 'prospect' }]);
  }
  await syncCallStart(call, line, deps);
  return { status: 'processed', callId: call.id, note: browserTarget ? 'inbound: ringing browser' : 'inbound: answering caller' };
}

/**
 * A browser call appeared in the webhooks (the rep's WebRTC client dialled it
 * directly). Match it to a line by caller id, then re-run compliance server
 * side: a client that skipped /api/calls/check is hung up here.
 */
async function startBrowserOutbound(event: ProviderCallEvent, deps: CallDeps): Promise<CallEventResult> {
  const from = deps.toE164(event.from);
  // The dialer page sets the caller id to the line's own number, so that is how the call is matched.
  const line = from ? await deps.store.lines.getByNumber(from) : null;
  if (!line) return { status: 'ignored', note: 'outbound call on an unknown line' };
  const to = deps.toE164(event.to);
  if (!to) {
    await deps.provider.calls.hangup(event.legId).catch(() => undefined);
    return { status: 'ignored', note: 'browser call to an invalid number; hung up' };
  }
  const person = await deps.twenty.findPersonByPhone(to).catch(() => null);
  const now = event.occurredAt || nowOf(deps).toISOString();
  let call = await deps.store.calls.create({
    ...blankCall(line, deps.provider.id, now),
    direction: 'outbound',
    channel: 'browser',
    state: 'browser_dialing',
    prospectNumber: to,
    browserLegId: event.legId,
    personId: person?.id ?? null,
  });
  const verdict = isOwnNumber(line, to)
    ? ({ ok: false, status: 400, error: 'self_contact' } as ApiFailure)
    : await checkCompliance(to, { personId: person?.id ?? null, channel: 'call' }, deps);
  if (!verdict.ok) {
    await deps.provider.calls.hangup(event.legId).catch(() => undefined);
    call = await deps.store.calls.update(call.id, {
      state: 'ended',
      outcome: verdict.error === 'blocked_calling_hours' || verdict.error === 'unknown_time_zone' ? 'blocked_calling_hours' : 'blocked_do_not_contact',
      endedAt: now,
      error: verdict.error,
    });
    await syncCall(call, deps);
    return { status: 'processed', callId: call.id, note: `browser call blocked server-side: ${verdict.error}` };
  }
  if (event.kind === 'call.answered') {
    return handleCallEvent(event, deps);
  }
  await syncCallStart(call, line, deps);
  return { status: 'processed', callId: call.id, note: 'browser call started' };
}

/** Download a finished recording into the RecordingStore, then transcribe it. */
async function saveRecording(call: Call, url: string, deps: CallDeps): Promise<Call> {
  try {
    const audio = await deps.provider.recordings.download(url);
    const ext = audio.contentType.includes('wav') ? 'wav' : 'mp3';
    const key = `${call.isVoicemail || call.voicemailStartedAt ? 'voicemails' : 'calls'}/${call.id}.${ext}`;
    await deps.recordings.put(key, audio.bytes, audio.contentType);
    let updated = await deps.store.calls.update(call.id, { recordingKey: key, transcriptStatus: deps.transcriber ? 'pending' : 'none' });
    if (deps.transcriber) {
      try {
        const { text } = await deps.transcriber.transcribe(audio);
        updated = await deps.store.calls.update(call.id, { transcript: text, transcriptStatus: 'done' });
      } catch (err) {
        deps.log.warn('transcription failed', { callId: call.id, error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' });
        updated = await deps.store.calls.update(call.id, { transcriptStatus: 'failed' });
      }
    }
    return updated;
  } catch (err) {
    deps.log.error('recording download failed', { callId: call.id, error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' });
    return call;
  }
}

/** Show a call in Twenty as soon as it starts (best effort; the final sync upserts the same record). */
async function syncCallStart(call: Call, line: PhoneLine, deps: CallDeps): Promise<void> {
  try {
    const id = await deps.twenty.upsertPhoneCall(call, line, { recordingUrl: null });
    if (!call.twentyRecordId) await deps.store.calls.update(call.id, { twentyRecordId: id });
  } catch (err) {
    deps.log.warn('twenty call-start sync failed', { callId: call.id, error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' });
  }
}

/** Write a finished call to Twenty (phoneCall + conversation). Failures are retried by the sweep. */
export async function syncCall(call: Call, deps: CallDeps): Promise<Call> {
  const line = await deps.store.lines.get(call.lineId);
  if (!line) return call;
  try {
    const recordingUrl = call.recordingKey ? deps.recordingUrl(call.id) : null;
    const id = await deps.twenty.upsertPhoneCall(call, line, { recordingUrl });
    const preview = call.isVoicemail ? `Voicemail${call.transcript ? `: ${call.transcript}` : ''}` : `${call.direction === 'inbound' ? 'Inbound' : 'Outbound'} call`;
    await deps.twenty.touchConversation({
      line,
      prospectNumber: call.prospectNumber,
      personId: call.personId,
      channel: 'CALL',
      preview,
      at: call.endedAt ?? call.startedAt,
      unread: call.direction === 'inbound' && call.outcome !== 'completed',
    });
    return deps.store.calls.update(call.id, { twentyRecordId: id, twentySyncedAt: nowOf(deps).toISOString() });
  } catch (err) {
    deps.log.warn('twenty call sync failed; will retry', { callId: call.id, error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' });
    return call;
  }
}

/** Retry Twenty sync for ended calls that have not been written yet. */
export async function sweepUnsyncedCalls(deps: CallDeps, limit = 50): Promise<number> {
  const pending = await deps.store.calls.listUnsynced(limit);
  let synced = 0;
  for (const call of pending) {
    const after = await syncCall(call, deps);
    if (after.twentySyncedAt) synced++;
  }
  return synced;
}

/** The rep's browser reports how its call ended (POST /api/calls/:id/end). */
export async function reportBrowserEnd(
  member: Pick<TwentyMember, 'workspaceMemberId'>,
  callId: string,
  cause: string,
  deps: Pick<CallDeps, 'store'>,
): Promise<{ ok: true } | ApiFailure> {
  const call = await deps.store.calls.get(callId);
  const line = call ? await deps.store.lines.get(call.lineId) : null;
  if (!call || !line || line.memberId !== member.workspaceMemberId) return { ok: false, status: 404, error: 'not_found' };
  await deps.store.calls.update(call.id, { browserEndCause: cause.slice(0, 200) });
  return { ok: true };
}

/** Status of one of the member's own calls (GET /api/calls/:id). */
export async function getOwnCall(member: Pick<TwentyMember, 'workspaceMemberId'>, callId: string, deps: Pick<CallDeps, 'store'>) {
  const call = await deps.store.calls.get(callId);
  const line = call ? await deps.store.lines.get(call.lineId) : null;
  if (!call || !line || line.memberId !== member.workspaceMemberId) return null;
  return {
    id: call.id,
    direction: call.direction,
    channel: call.channel,
    state: call.state,
    outcome: call.outcome,
    prospectNumber: call.prospectNumber,
    startedAt: call.startedAt,
    bridgedAt: call.bridgedAt,
    endedAt: call.endedAt,
    talkSeconds: call.talkSeconds,
  };
}
