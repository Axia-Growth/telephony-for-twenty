import { useEffect, useState } from 'react';

import { fetchPerson, type PersonSummary } from 'src/shared/twenty-data';

export type PersonState = { kind: 'loading' } | { kind: 'ready'; person: PersonSummary | null } | { kind: 'error'; message: string };

export const usePerson = (personId: string | null): PersonState => {
  const [state, setState] = useState<PersonState>({ kind: 'loading' });
  useEffect(() => {
    if (!personId) return setState({ kind: 'ready', person: null });
    let cancelled = false;
    fetchPerson(personId).then(
      (person) => !cancelled && setState({ kind: 'ready', person }),
      (error: unknown) => !cancelled && setState({ kind: 'error', message: error instanceof Error ? error.message : 'Could not load this person' }),
    );
    return () => {
      cancelled = true;
    };
  }, [personId]);
  return state;
};
