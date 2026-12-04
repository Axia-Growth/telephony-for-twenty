import { useCallback, useEffect, useRef, useState } from 'react';

import { isAuthExpiredError } from 'src/shared/app-auth';
import { DialerPanel } from 'src/shared/dialer-panel';
import { TextComposer } from 'src/shared/text-composer';
import {
  callSummary,
  mergeThread,
  nextPollDelayMs,
  recordingLink,
  type ThreadEntry,
} from 'src/shared/thread';
import { fetchCalls, fetchTexts } from 'src/shared/twenty-data';
import { Button, NewTabLink, Notice, palette } from 'src/shared/ui';
import { usePerson } from 'src/shared/use-person';
import { usePrecheck } from 'src/shared/use-precheck';

const when = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
};

const Entry = ({ entry, isDark }: { entry: ThreadEntry; isDark: boolean }) => {
  const c = palette(isDark);
  const inbound = entry.record.direction === 'INBOUND';
  const box = {
    alignSelf: inbound ? 'flex-start' : 'flex-end',
    maxWidth: '85%',
    padding: '8px 10px',
    borderRadius: '10px',
    border: `1px solid ${c.border}`,
    background: c.surface,
    color: c.text,
    fontSize: '13px',
  } as const;
  const meta = <div style={{ color: c.muted, fontSize: '11px', marginTop: '4px' }}>{when(entry.at)}</div>;

  if (entry.kind === 'sms') {
    const failed = entry.record.status === 'FAILED' || entry.record.status === 'BLOCKED';
    return (
      <div style={box}>
        <div style={{ whiteSpace: 'pre-wrap' }}>{entry.record.body}</div>
        {failed ? <div style={{ color: c.danger, fontSize: '11px' }}>Not delivered ({entry.record.status?.toLowerCase()})</div> : null}
        {meta}
      </div>
    );
  }
  const call = entry.record;
  const recording = recordingLink(call);
  return (
    <div style={box}>
      <div style={{ fontWeight: 500 }}>
        {call.isVoicemail ? <span style={{ color: c.accent, marginRight: '6px' }}>● Voicemail</span> : null}
        {callSummary(call)}
      </div>
      {recording ? (
        <div style={{ marginTop: '6px' }}>
          <NewTabLink href={recording} isDark={isDark}>Play recording</NewTabLink>
        </div>
      ) : null}
      {call.transcript ? (
        <div style={{ marginTop: '6px', color: c.muted, whiteSpace: 'pre-wrap' }}>{call.transcript}</div>
      ) : null}
      {meta}
    </div>
  );
};

/** The Phone tab: calls and texts with this person, newest first, plus Call and a composer. */
export const PhoneThreadView = ({ personId, isDark }: { personId: string | null; isDark: boolean }) => {
  const person = usePerson(personId);
  const smsCheck = usePrecheck(personId, 'sms');
  const [entries, setEntries] = useState<ThreadEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [calling, setCalling] = useState(false);
  const stopped = useRef(false);
  const entriesRef = useRef<ThreadEntry[] | null>(null);
  entriesRef.current = entries;

  const load = useCallback(async () => {
    if (!personId) return;
    try {
      const [calls, texts] = await Promise.all([fetchCalls(personId), fetchTexts(personId)]);
      setEntries(mergeThread(calls, texts));
      setError(null);
    } catch (e) {
      if (isAuthExpiredError(e)) stopped.current = true;
      setError(e instanceof Error ? e.message : 'Could not load calls and texts');
    }
  }, [personId]);

  useEffect(() => {
    stopped.current = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const tick = async () => {
      await load();
      if (cancelled || stopped.current) return;
      timer = setTimeout(tick, nextPollDelayMs(entriesRef.current ?? []));
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  const c = palette(isDark);
  if (!personId) return <Notice tone="info" isDark={isDark}>Open a person to see their calls and texts.</Notice>;
  const phone = person.kind === 'ready' ? person.person?.phone ?? null : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', color: c.text, height: '100%' }}>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <Button isDark={isDark} onClick={() => setCalling((v) => !v)} disabled={person.kind === 'ready' && !phone}>
          {calling ? 'Close dialer' : 'Call'}
        </Button>
        {phone ? <span style={{ color: c.muted, fontSize: '12px' }}>{phone}</span> : null}
      </div>
      {calling ? <DialerPanel personId={personId} isDark={isDark} /> : null}
      <TextComposer
        personId={personId}
        to={phone}
        isDark={isDark}
        disabledReason={smsCheck.kind === 'blocked' ? smsCheck.message : null}
        onSent={() => void load()}
      />
      {error ? <Notice tone="error" isDark={isDark}>{error}</Notice> : null}
      {entries === null && !error ? <Notice tone="info" isDark={isDark}>Loading…</Notice> : null}
      {entries !== null && entries.length === 0 ? (
        <Notice tone="info" isDark={isDark}>No calls or texts with this person yet.</Notice>
      ) : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', overflowY: 'auto' }}>
        {(entries ?? []).map((entry) => (
          <Entry key={`${entry.kind}:${entry.id}`} entry={entry} isDark={isDark} />
        ))}
      </div>
    </div>
  );
};
