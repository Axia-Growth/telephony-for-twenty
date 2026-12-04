// Pure helpers for the Phone tab: merge calls and texts into one
// newest-first thread and format each entry. Self-contained for node --test.

export type PhoneCallRecord = {
  id: string;
  name?: string | null;
  direction?: string | null;
  outcome?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  talkSeconds?: number | null;
  isVoicemail?: boolean | null;
  transcript?: string | null;
  recordingUrl?: { primaryLinkUrl?: string | null } | null;
  createdAt?: string | null;
};

export type SmsMessageRecord = {
  id: string;
  body?: string | null;
  direction?: string | null;
  status?: string | null;
  sentAt?: string | null;
  createdAt?: string | null;
};

export type ThreadEntry =
  | { kind: 'call'; id: string; at: string; record: PhoneCallRecord }
  | { kind: 'sms'; id: string; at: string; record: SmsMessageRecord };

const timeOf = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

/** Calls and texts in one list, newest first. Entries with no timestamp sort last. */
export const mergeThread = (calls: PhoneCallRecord[], texts: SmsMessageRecord[]): ThreadEntry[] => {
  const entries: ThreadEntry[] = [
    ...calls.map((record): ThreadEntry => ({ kind: 'call', id: record.id, at: record.startedAt ?? record.createdAt ?? '', record })),
    ...texts.map((record): ThreadEntry => ({ kind: 'sms', id: record.id, at: record.sentAt ?? record.createdAt ?? '', record })),
  ];
  return entries.sort((a, b) => timeOf(b.at) - timeOf(a.at) || a.id.localeCompare(b.id));
};

export const formatDuration = (seconds: number | null | undefined): string => {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return '';
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};

const OUTCOME_LABELS: Record<string, string> = {
  COMPLETED: 'Connected',
  REP_NO_ANSWER: 'Rep did not answer',
  REP_BUSY: 'Rep line busy',
  REP_VOICEMAIL: 'Rep voicemail',
  REP_DECLINED: 'Rep declined',
  REP_HUNG_UP: 'Rep hung up',
  PROSPECT_NO_ANSWER: 'No answer',
  PROSPECT_BUSY: 'Busy',
  PROSPECT_VOICEMAIL: 'Reached voicemail',
  PROSPECT_HUNG_UP: 'Lead hung up',
  VOICEMAIL_LEFT: 'Voicemail left',
  BLOCKED_DO_NOT_CONTACT: 'Blocked (do not contact)',
  BLOCKED_CALLING_HOURS: 'Blocked (calling hours)',
  FAILED: 'Failed',
  IN_PROGRESS: 'In progress',
};

/** e.g. "Outbound call · 3m 12s · Connected" or "Voicemail · 42s". */
export const callSummary = (call: PhoneCallRecord): string => {
  if (call.isVoicemail) return ['Voicemail', formatDuration(call.talkSeconds)].filter(Boolean).join(' · ');
  const dir = call.direction === 'INBOUND' ? 'Inbound call' : 'Outbound call';
  const outcome = call.outcome ? OUTCOME_LABELS[call.outcome] ?? call.outcome : '';
  return [dir, formatDuration(call.talkSeconds), outcome].filter(Boolean).join(' · ');
};

export const recordingLink = (call: PhoneCallRecord): string | null => {
  const url = call.recordingUrl?.primaryLinkUrl;
  return url && /^https:\/\//i.test(url) ? url : null;
};

/** Trim a composer message; null when there is nothing to send. */
export const normalizeOutgoingText = (raw: string): string | null => {
  const text = raw.replace(/\r\n/g, '\n').trim();
  return text.length === 0 ? null : text;
};

/** Poll faster while something is in progress, slower when idle. */
export const nextPollDelayMs = (entries: ThreadEntry[]): number =>
  entries.some((e) => e.kind === 'call' && e.record.outcome === 'IN_PROGRESS') ? 5_000 : 20_000;
