/**
 * Voicemail inbox: voicemails left on the caller's OWN line only.
 */

import type { Call } from '../domain/types.js';
import type { Store } from '../store/types.js';
import type { TwentyClient } from '../twenty/types.js';

export const VOICEMAIL_LOOKBACK_DAYS = 90;
export const VOICEMAIL_PAGE_SIZE = 50;

export interface VoicemailItem {
  id: string;
  from: string;
  personId: string | null;
  personName: string | null;
  receivedAt: string;
  durationSeconds: number | null;
  heard: boolean;
  transcript: string | null;
  hasAudio: boolean;
}

export interface InboxDeps {
  store: Store;
  twenty: Pick<TwentyClient, 'getPerson'>;
  now?: () => Date;
}

export async function listVoicemails(memberId: string, deps: InboxDeps): Promise<{ items: VoicemailItem[]; unheard: number } | null> {
  const line = await deps.store.lines.getByMember(memberId);
  if (!line) return null;
  const since = new Date((deps.now?.() ?? new Date()).getTime() - VOICEMAIL_LOOKBACK_DAYS * 86_400_000).toISOString();
  const calls = await deps.store.calls.listVoicemails([line.id], { since, limit: VOICEMAIL_PAGE_SIZE });
  const names = new Map<string, string | null>();
  for (const c of calls) {
    if (c.personId && !names.has(c.personId)) {
      names.set(c.personId, (await deps.twenty.getPerson(c.personId).catch(() => null))?.name ?? null);
    }
  }
  const items = calls.map((c) => toItem(c, c.personId ? names.get(c.personId) ?? null : null));
  return { items, unheard: items.filter((i) => !i.heard).length };
}

function toItem(c: Call, personName: string | null): VoicemailItem {
  return {
    id: c.id,
    from: c.prospectNumber,
    personId: c.personId,
    personName,
    receivedAt: c.startedAt,
    durationSeconds: c.talkSeconds,
    heard: Boolean(c.voicemailHeardAt),
    transcript: c.transcript,
    hasAudio: Boolean(c.recordingKey),
  };
}

/** The voicemail if it is on this member's line, else null (never reveal other lines' voicemails). */
export async function ownVoicemail(memberId: string, callId: string, deps: Pick<InboxDeps, 'store'>): Promise<Call | null> {
  const call = await deps.store.calls.get(callId);
  if (!call || !call.isVoicemail) return null;
  const line = await deps.store.lines.get(call.lineId);
  return line && line.memberId === memberId ? call : null;
}

export async function markHeard(memberId: string, callId: string, deps: InboxDeps): Promise<boolean> {
  const call = await ownVoicemail(memberId, callId, deps);
  if (!call) return false;
  if (!call.voicemailHeardAt) await deps.store.calls.update(call.id, { voicemailHeardAt: (deps.now?.() ?? new Date()).toISOString() });
  return true;
}
