import { useState } from 'react';

import { sendText } from 'src/shared/companion-api';
import { normalizeOutgoingText } from 'src/shared/thread';
import { Button, Notice, palette } from 'src/shared/ui';

/** Text box + Send. The companion runs the do-not-contact and calling-hours checks. */
export const TextComposer = ({
  personId,
  to,
  isDark,
  disabledReason,
  onSent,
}: {
  personId: string | null;
  to: string | null;
  isDark: boolean;
  disabledReason?: string | null;
  onSent?: () => void;
}) => {
  const c = palette(isDark);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const send = () => {
    const body = normalizeOutgoingText(text);
    if (!body || !to || sending) return;
    setSending(true);
    setError(null);
    setSent(false);
    void sendText({ personId, to, text: body }).then((result) => {
      setSending(false);
      if (!result.ok) return setError(result.message);
      setText('');
      setSent(true);
      onSent?.();
    });
  };

  if (!to) return <Notice tone="warn" isDark={isDark}>This person has no phone number.</Notice>;
  if (disabledReason) return <Notice tone="warn" isDark={isDark}>{disabledReason}</Notice>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`Text ${to}`}
        rows={3}
        maxLength={1600}
        style={{
          width: '100%',
          boxSizing: 'border-box',
          padding: '8px',
          borderRadius: '8px',
          border: `1px solid ${c.border}`,
          background: c.surface,
          color: c.text,
          fontSize: '13px',
          resize: 'vertical',
        }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <Button isDark={isDark} onClick={send} disabled={sending || !normalizeOutgoingText(text)}>
          {sending ? 'Sending…' : 'Send'}
        </Button>
        {sent ? <span style={{ color: c.muted, fontSize: '12px' }}>Sent</span> : null}
      </div>
      {error ? <Notice tone="error" isDark={isDark}>{error}</Notice> : null}
    </div>
  );
};
