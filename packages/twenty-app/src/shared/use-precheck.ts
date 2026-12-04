import { useEffect, useState } from 'react';

import { fetchPrecheck } from 'src/shared/companion-api';
import { precheckNotice } from 'src/shared/companion-errors';

export type PrecheckState =
  | { kind: 'loading' }
  | { kind: 'allowed' }
  | { kind: 'blocked'; message: string }
  | { kind: 'error'; message: string };

/** Do-not-contact + calling-hours status for this person, from the companion. */
export const usePrecheck = (personId: string | null, channel: 'call' | 'sms'): PrecheckState => {
  const [state, setState] = useState<PrecheckState>({ kind: 'loading' });
  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    void fetchPrecheck(personId, channel).then((result) => {
      if (cancelled) return;
      if (!result.ok) return setState({ kind: 'error', message: result.message });
      const notice = precheckNotice(result.data);
      setState(notice ? { kind: 'blocked', message: notice } : { kind: 'allowed' });
    });
    return () => {
      cancelled = true;
    };
  }, [personId, channel]);
  return state;
};
