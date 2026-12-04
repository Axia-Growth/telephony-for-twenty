import { useCallback, useEffect, useState } from 'react';

import { mintDialerSession } from 'src/shared/companion-api';
import { Button, NewTabLink, Notice } from 'src/shared/ui';
import { usePrecheck } from 'src/shared/use-precheck';

// Browser calling. Front components run in a Web Worker with no
// RTCPeerConnection, so the dialer is a companion page embedded in a real
// <iframe allow="microphone">. The app requests microphone permission for the
// companion origin (requestedIframeMediaPermissions); on a Twenty server that
// cannot grant it, the "Open dialer in a new tab" link always works.

type LinkState = { kind: 'idle' } | { kind: 'minting' } | { kind: 'ready'; url: string } | { kind: 'error'; message: string };

export const DialerPanel = ({ personId, isDark }: { personId: string | null; isDark: boolean }) => {
  const precheck = usePrecheck(personId, 'call');
  const [link, setLink] = useState<LinkState>({ kind: 'idle' });

  const mint = useCallback(() => {
    setLink({ kind: 'minting' });
    void mintDialerSession(personId).then((result) =>
      setLink(result.ok ? { kind: 'ready', url: result.data.url } : { kind: 'error', message: result.message }),
    );
  }, [personId]);

  // Mint as soon as the checks pass, so the dialer is ready when the panel opens.
  useEffect(() => {
    if (precheck.kind === 'allowed' && link.kind === 'idle') mint();
  }, [precheck.kind, link.kind, mint]);

  if (precheck.kind === 'loading') return <Notice tone="info" isDark={isDark}>Checking calling rules…</Notice>;
  if (precheck.kind === 'blocked') return <Notice tone="warn" isDark={isDark}>{precheck.message}</Notice>;
  if (precheck.kind === 'error') return <Notice tone="error" isDark={isDark}>{precheck.message}</Notice>;

  if (link.kind === 'idle' || link.kind === 'minting') return <Notice tone="info" isDark={isDark}>Preparing the dialer…</Notice>;
  if (link.kind === 'error') {
    return (
      <div>
        <Notice tone="error" isDark={isDark}>{link.message}</Notice>
        <Button isDark={isDark} onClick={mint}>Try again</Button>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', height: '100%' }}>
      <iframe
        src={link.url}
        title="Dialer"
        allow="microphone; autoplay"
        style={{ border: 'none', width: '100%', minHeight: '520px', flex: 1, borderRadius: '8px' }}
      />
      <div>
        <NewTabLink href={link.url} isDark={isDark}>Open dialer in a new tab</NewTabLink>
      </div>
    </div>
  );
};
